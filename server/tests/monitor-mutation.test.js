import request from 'supertest';
import { beforeEach, expect, it, vi } from 'vitest';
import app from '../src/app.js';
import { monitorMutationLimits } from '../src/middleware/monitor-rate-limit.middleware.js';
import { signAccessToken } from '../src/utils/token.js';

const { query, connect, resolve4, resolve6, logs } = vi.hoisted(() => ({
  query: vi.fn(), connect: vi.fn(), resolve4: vi.fn(), resolve6: vi.fn(), logs: [],
}));
vi.mock('node:dns/promises', () => ({ default: { Resolver: class {
  resolve4 = resolve4;
  resolve6 = resolve6;
  cancel() {}
} } }));
vi.mock('../src/config/env.js', () => ({
  env: { NODE_ENV: 'test', MAX_MONITORS_PER_USER: 2, MAX_ACTIVE_MONITORS_GLOBAL: 20, LOG_LEVEL: 'info', ACCESS_TOKEN_SECRET: '01'.repeat(32),
    AUTH_TRUSTED_ORIGINS: ['https://app.example.test'] },
}));
vi.mock('../src/config/logger.js', async (original) => {
  const { createLogger } = await original();
  return { logger: createLogger('info', { write: (line) => logs.push(line) }) };
});
vi.mock('../src/db/index.js', () => ({
  getPool: () => ({ query, connect }), verifyDatabaseConnection: vi.fn(),
}));

const owner = { id: 'a5ec5cc0-11d2-4d71-b05f-70cedc77d159', isEmailVerified: true };
const id = '620da947-6b19-4d3f-bc17-884e4f67a961';
const base = '/api/v1/monitors';
const path = `${base}/${id}`;
const createdAt = '2026-01-01T00:00:00.000Z';
const updatedAt = '2026-01-02T00:00:00.000Z';
const initial = { id, name: 'Private monitor fixture', targetUrl: 'https://offline.example.test/?private=query',
  intervalSeconds: 900, isActive: false, createdAt, updatedAt: createdAt };
const token = () => signAccessToken(owner.id, '620da947-6b19-4d3f-bc17-884e4f67a960');
let saved;

function mutate(method = 'patch', endpoint = path, authenticated = true) {
  const call = request(app)[method](endpoint).set('X-CSRF-Protection', '1');
  return authenticated ? call.set('Cookie', `accessToken=${token()}`) : call;
}

function expectError(response, code) {
  expect(response.headers['cache-control']).toBe('no-store');
  expect(response.body).toMatchObject({ success: false, code, requestId: response.headers['x-request-id'] });
}

beforeEach(async () => {
  await Promise.all([
    monitorMutationLimits.process.resetKey('monitor mutation'), monitorMutationLimits.ip.resetKey('127.0.0.1'),
    monitorMutationLimits.account.resetKey(owner.id),
  ]);
  saved = { ...initial };
  logs.length = 0;
  connect.mockReset().mockResolvedValue({ query, release: vi.fn() });
  resolve4.mockReset().mockResolvedValue(['8.8.8.8']);
  resolve6.mockReset().mockResolvedValue(['2606:4700::1111']);
  query.mockReset().mockImplementation(async (sql, params) => {
    if (sql.includes('count(*)')) return { rows: [{ count: 0 }] };
    if (sql.includes('JOIN public.users') || sql.includes('FROM public.users')) return { rows: [owner] };
    if (sql.includes('FOR NO KEY UPDATE')) return { rows: saved ? [{ ...saved }] : [] };
    if (sql.startsWith('UPDATE public.incidents')) return { rows: [] };
    if (sql.startsWith('SELECT 1 FROM public.monitors')) return { rowCount: Number(Boolean(saved)) };
    if (sql.startsWith('DELETE')) {
      const rowCount = Number(Boolean(saved));
      saved = null;
      return { rowCount };
    }
    if (sql.startsWith('UPDATE') && saved) {
      const fields = { name: 'name', target_url: 'targetUrl', interval_seconds: 'intervalSeconds', is_active: 'isActive' };
      for (const [, column, position] of sql.matchAll(/(\w+) = \$(\d+)/g)) {
        if (Object.hasOwn(fields, column)) saved[fields[column]] = params[Number(position) - 1];
      }
      saved.updatedAt = updatedAt;
      return { rows: [{ ...saved }] };
    }
    return { rows: [] };
  });
});

it.each([
  [{ name: '  Renamed  ' }, { name: 'Renamed' }, 'name = $3'],
  [{ intervalSeconds: 60 }, { intervalSeconds: 60 }, 'interval_seconds = $3'],
  [{ isActive: true }, { isActive: true }, 'is_active = $3'],
  [{ name: 'Renamed', isActive: true, intervalSeconds: 3600 }, { name: 'Renamed', isActive: true, intervalSeconds: 3600 },
    'name = $3, interval_seconds = $4, is_active = $5'],
])('updates only supplied fields for %j', async (input, changes, clauses) => {
  const response = await mutate().send(input).expect(200);
  expect(response.headers['cache-control']).toBe('no-store');
  expect(response.body).toEqual({ success: true, message: 'Monitor updated successfully.',
    data: { monitor: { ...initial, ...changes, updatedAt } } });
  const [sql, params] = query.mock.calls.find(([sql]) => sql.startsWith('UPDATE public.monitors'));
  expect(sql).toContain(`SET ${clauses},`);
  expect(sql).toContain('updated_at = clock_timestamp()');
  const publicColumns = sql.split(' RETURNING ')[1];
  expect(publicColumns).not.toContain('next_check_at');
  expect(sql).toContain('WHERE id = $1 AND user_id = $2 RETURNING id, name');
  expect(params.slice(0, 2)).toEqual([id, owner.id]);
  expect(resolve4).not.toHaveBeenCalled();
  expect(query.mock.calls[2][0]).toContain('FROM public.users WHERE id = $1 FOR NO KEY UPDATE');
  expect(query.mock.lastCall).toEqual(['COMMIT']);
});

it.each([
  {}, [], { name: null }, { name: 123 }, { targetUrl: null }, { targetUrl: 123 },
  { intervalSeconds: null }, { intervalSeconds: '300' }, { intervalSeconds: 120 },
  { isActive: null }, { isActive: 'false' }, { isActive: 1 },
  { userId: owner.id }, { id }, { updatedAt }, { status: 'up' },
].map((body) => [body]))('rejects invalid patch input %j', async (body) => {
  expectError(await mutate().send(body).expect(400), 'VALIDATION_ERROR');
  expect(query).toHaveBeenCalledTimes(1);
  expect(resolve4).not.toHaveBeenCalled();
});

it('checks ownership before DNS, stores the canonical URL and keeps sensitive data out of logs', async () => {
  const response = await mutate('patch', path + '?trace=raw-query')
    .send({ targetUrl: 'HTTPS://EXAMPLE.COM.:443/status?probe=private-value' }).expect(200);
  expect(response.body.data.monitor).toEqual({ ...initial, updatedAt, targetUrl: 'https://example.com/status?probe=private-value' });
  expect(query.mock.calls[1]).toEqual(['SELECT 1 FROM public.monitors WHERE id = $1 AND user_id = $2', [id, owner.id]]);
  expect(query.mock.invocationCallOrder[1]).toBeLessThan(resolve4.mock.invocationCallOrder[0]);
  expect(resolve4.mock.invocationCallOrder[0]).toBeLessThan(connect.mock.invocationCallOrder[0]);
  expect(query.mock.calls[4][0]).toContain('WHERE id = $1 AND user_id = $2 FOR NO KEY UPDATE');
  expect(query.mock.calls[5][1]).toEqual([id, owner.id, 'https://example.com/status?probe=private-value']);
  expect(query.mock.calls[6][1]).toEqual([id, 'TARGET_CHANGED']);
  expect(query.mock.lastCall).toEqual(['COMMIT']);
  expect(logs.map(JSON.parse)).toContainEqual(expect.objectContaining({ path: base + '/:monitorId', statusCode: 200 }));
  expect(logs.join('')).not.toMatch(/raw-query|private-value|Private monitor fixture|620da947/);
});

it.each([['unsafe', 400, 'MONITOR_TARGET_NOT_ALLOWED'], ['timeout', 503, 'MONITOR_DNS_UNAVAILABLE']])(
  'preserves the saved URL after %s DNS', async (failure, status, code) => {
    if (failure === 'unsafe') resolve4.mockResolvedValue(['127.0.0.1']);
    else resolve6.mockRejectedValue(Object.assign(new Error('private resolver diagnostic'), { code: 'ETIMEOUT' }));
    const response = await mutate().send({ targetUrl: 'https://example.com' }).expect(status);
    expectError(response, code);
    expect(query).toHaveBeenCalledTimes(2);
    expect(saved).toEqual(initial);
    expect(response.text + logs.join('')).not.toMatch(/127\.0\.0\.1|private resolver diagnostic/);
  },
);

it('applies repeated pause and resume as explicit state without DNS', async () => {
  for (const isActive of [true, true, false, false, true]) {
    const response = await mutate().send({ isActive }).expect(200);
    expect(response.body.data.monitor).toEqual({ ...initial, isActive, updatedAt });
  }
  expect(resolve4).not.toHaveBeenCalled();
});

it('permanently deletes with owner scope and uses the same 404 for missing and inaccessible records', async () => {
  expect((await mutate('delete').expect(200)).body).toEqual({ success: true, message: 'Monitor deleted successfully.' });
  expect(query.mock.lastCall).toEqual(['DELETE FROM public.monitors WHERE id = $1 AND user_id = $2', [id, owner.id]]);
  for (const response of [
    await mutate('delete').expect(404),
    await mutate().send({ name: 'Other' }).expect(404),
    await mutate().send({ targetUrl: 'https://example.com/' }).expect(404),
  ]) {
    expectError(response, 'MONITOR_NOT_FOUND');
    expect(response.body.message).toBe('Monitor not found.');
  }
  expect(resolve4).not.toHaveBeenCalled();
});

it.each(['patch', 'delete'])('protects %s with session, verification, CSRF, and UUID validation', async (method) => {
  expectError(await request(app)[method](path).expect(403), 'CSRF_HEADER_REQUIRED');
  expectError(await mutate(method).set('Origin', 'https://foreign.example.test').expect(403), 'UNTRUSTED_ORIGIN');
  expectError(await mutate(method, path, false).expect(401), 'AUTH_REQUIRED');
  query.mockResolvedValueOnce({ rows: [] });
  expectError(await mutate(method).expect(401), 'SESSION_INVALID');
  query.mockResolvedValueOnce({ rows: [{ ...owner, isEmailVerified: false }] });
  expectError(await mutate(method).expect(403), 'EMAIL_NOT_VERIFIED');
  expectError(await mutate(method, base + '/invalid-uuid').expect(400), 'VALIDATION_ERROR');
  expectError(await mutate(method, base + '/%E0%A4%A').expect(400), 'VALIDATION_ERROR');
  expect(query.mock.calls.every(([sql]) => sql.includes('JOIN public.users'))).toBe(true);
});

it('rejects DELETE bodies with mutation fields and sanitizes a database failure', async () => {
  expectError(await mutate('delete').send({ name: 'forbidden' }).expect(400), 'VALIDATION_ERROR');
  expectError(await mutate('delete').type('form').send({ name: 'forbidden' }).expect(400), 'VALIDATION_ERROR');
  expectError(await mutate('delete').type('json').send('{"name":').expect(400), 'INVALID_JSON');
  expect(saved).toEqual(initial);
  query.mockResolvedValueOnce({ rows: [owner] }).mockRejectedValueOnce(new Error('private SQL diagnostic'));
  const response = await mutate('delete').expect(500);
  expectError(response, 'INTERNAL_SERVER_ERROR');
  expect(response.text + logs.join('')).not.toContain('private SQL diagnostic');
});

it('accepts an empty JSON object with DELETE', async () => {
  await mutate('delete').send({}).expect(200);
  expect(saved).toBeNull();
});

it('shares PATCH and DELETE rate limits and keeps read and create counters independent', async () => {
  for (let i = 0; i < 40; i++) await mutate().send({}).expect(400);
  const response = await mutate('delete').expect(429);
  expectError(response, 'RATE_LIMITED');
  expect(Number(response.headers['retry-after'])).toBeGreaterThan(0);
  await mutate('get', base).expect(200);
  await mutate('post', base).send({}).expect(400);
  expect(resolve4).not.toHaveBeenCalled();
});
