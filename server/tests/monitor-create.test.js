import request from 'supertest';
import { beforeEach, expect, it, vi } from 'vitest';
import app from '../src/app.js';
import { monitorCreationLimits } from '../src/middleware/monitor-rate-limit.middleware.js';
import { signAccessToken } from '../src/utils/token.js';

const { connect, query, transactionQuery, release, resolve4, resolve6, logs } = vi.hoisted(() => ({
  connect: vi.fn(), query: vi.fn(), transactionQuery: vi.fn(), release: vi.fn(),
  resolve4: vi.fn(), resolve6: vi.fn(), logs: [],
}));

vi.mock('node:dns/promises', () => ({
  default: { Resolver: class {
    resolve4 = resolve4;
    resolve6 = resolve6;
    cancel() {}
  } },
}));
vi.mock('../src/config/env.js', () => ({
  env: {
    NODE_ENV: 'test', MAX_MONITORS_PER_USER: 2, MAX_ACTIVE_MONITORS_GLOBAL: 20, LOG_LEVEL: 'info', ACCESS_TOKEN_SECRET: '01'.repeat(32),
    AUTH_TRUSTED_ORIGINS: ['https://app.example.test'],
  },
}));
vi.mock('../src/config/logger.js', async (importOriginal) => {
  const { createLogger } = await importOriginal();
  return { logger: createLogger('info', { write: (line) => logs.push(line) }) };
});
vi.mock('../src/db/index.js', () => ({
  getPool: () => ({ query, connect }),
  verifyDatabaseConnection: vi.fn(),
}));

const path = '/api/v1/monitors';
const owner = { id: 'a5ec5cc0-11d2-4d71-b05f-70cedc77d159', isEmailVerified: true };
const otherOwner = 'a5ec5cc0-11d2-4d71-b05f-70cedc77d160';
const sessionId = '620da947-6b19-4d3f-bc17-884e4f67a960';
const monitorId = '620da947-6b19-4d3f-bc17-884e4f67a961';
const timestamp = new Date('2026-01-01T02:03:04.000Z');
const input = { name: '  Private monitor label 🐺  ', targetUrl: ' HTTPS://Example.COM.:443/health?probe=fixture-private-query ' };
const canonical = 'https://example.com/health?probe=fixture-private-query';

function post(userId = owner.id, endpoint = path) {
  const call = request(app).post(endpoint).set('X-CSRF-Protection', '1');
  return userId ? call.set('Cookie', `accessToken=${signAccessToken(userId, sessionId)}`) : call;
}

function expectPublicError(response, code, route = path) {
  const requestId = response.headers['x-request-id'];
  expect(requestId).toMatch(/^[a-f0-9-]{36}$/);
  expect(response.body).toMatchObject({ success: false, code, requestId });
  if (route) expect(response.headers['cache-control']).toBe('no-store');
  expect(logs.map(JSON.parse).find((entry) => entry.requestId === requestId))
    .toMatchObject({ path: route, statusCode: response.status, code });
}

beforeEach(async () => {
  await Promise.all([
    monitorCreationLimits.process.resetKey('monitor creation'), monitorCreationLimits.ip.resetKey('127.0.0.1'),
    monitorCreationLimits.account.resetKey(owner.id), monitorCreationLimits.account.resetKey(otherOwner),
  ]);
  logs.length = 0;
  resolve4.mockReset().mockResolvedValue(['8.8.8.8']);
  resolve6.mockReset().mockResolvedValue(['2606:4700::1111']);
  query.mockReset().mockResolvedValue({ rows: [owner] });
  release.mockReset();
  connect.mockReset().mockResolvedValue({ query: transactionQuery, release });
  transactionQuery.mockReset().mockImplementation(async (sql, values) => {
    if (sql.includes('FOR NO KEY UPDATE')) return { rows: [owner] };
    if (sql.includes('count(*)')) return { rows: [{ count: 0 }] };
    if (sql.includes('INSERT INTO public.monitors')) {
      const [, name, targetUrl, intervalSeconds] = values;
      return { rows: [{ id: monitorId, name, targetUrl, intervalSeconds, isActive: true, createdAt: timestamp, updatedAt: timestamp }] };
    }
    return { rows: [] };
  });
});

it('canonicalizes input before opening a transaction and returns only public fields', async () => {
  resolve6.mockImplementation(async () => {
    expect(connect).not.toHaveBeenCalled();
    return ['2606:4700::1111'];
  });
  const response = await post(owner.id, `${path}?trace=private-request-query`).set('Origin', 'https://app.example.test')
    .send(input).expect(201);
  expect(response.headers['cache-control']).toBe('no-store');
  expect(response.body).toEqual({
    success: true, message: 'Monitor created successfully.', data: { monitor: {
      id: monitorId, name: input.name.trim(), targetUrl: canonical, intervalSeconds: 300, isActive: true,
      createdAt: timestamp.toISOString(), updatedAt: timestamp.toISOString(),
    } },
  });
  expect(query).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('JOIN public.users'), [sessionId, owner.id]);
  expect(transactionQuery.mock.calls).toEqual([
    ['BEGIN ISOLATION LEVEL READ COMMITTED'],
    [expect.stringContaining('FOR NO KEY UPDATE'), [owner.id]],
    [expect.stringContaining('WHERE user_id = $1'), [owner.id]],
    [expect.stringContaining('pg_advisory_xact_lock')],
    [expect.stringContaining('WHERE is_active')],
    [expect.stringContaining('VALUES ($1, $2, $3, $4)'), [owner.id, input.name.trim(), canonical, 300]],
    ['COMMIT'],
  ]);
  expect(transactionQuery.mock.calls[5][0]).not.toMatch(/RETURNING \*|RETURNING user_id|private-query/);
  expect(release).toHaveBeenCalledExactlyOnceWith(false);
  expect(logs.map(JSON.parse)).toContainEqual(expect.objectContaining({
    path, statusCode: 201, requestId: response.headers['x-request-id'],
  }));
  expect(logs.join('')).not.toMatch(/private monitor label|fixture-private-query|private-request-query|Example\.COM|accessToken/i);
});

it.each([60, 300, 900, 1800, 3600])('accepts interval %i and the Unicode name limit', async (intervalSeconds) => {
  const response = await post().send({ ...input, name: '🐺'.repeat(100), intervalSeconds }).expect(201);
  expect(response.body.data.monitor).toMatchObject({ intervalSeconds, name: '🐺'.repeat(100) });
});

it.each([
  ['name', ''], ['name', '   '], ['name', '🐺'.repeat(101)], ['name', 'a\u0000b'], ['name', 'a\ud800b'],
  ['targetUrl', ''], ['targetUrl', 'a'.repeat(2049)], ['targetUrl', 'https://example.com/\u0000'],
  ['targetUrl', 'https://example.com/\ud800'], ['intervalSeconds', 120], ['intervalSeconds', '300'],
  ['intervalSeconds', null],
])('rejects invalid %s with a safe field-level error', async (field, value) => {
  const response = await post().send({ ...input, [field]: value }).expect(400);
  expectPublicError(response, 'VALIDATION_ERROR');
  expect(response.body.details).toEqual([{ field, message: expect.any(String) }]);
  expect(response.text).not.toContain('fixture-private-query');
  expect(resolve4).not.toHaveBeenCalled();
  expect(connect).not.toHaveBeenCalled();
});

it('rejects client-selected owner and status fields at the request boundary', async () => {
  const response = await post()
    .send({ ...input, userId: otherOwner, user_id: otherOwner, isActive: false, status: 'up', id: monitorId })
    .expect(400);
  expectPublicError(response, 'VALIDATION_ERROR');
  expect(response.body.details).toEqual([{ field: 'body', message: 'Unexpected fields are not allowed' }]);
  expect(response.text + logs.join('')).not.toContain(otherOwner);
  expect(resolve4).not.toHaveBeenCalled();
  expect(connect).not.toHaveBeenCalled();
});

it('requires CSRF, authentication, an active session and verified email before resolving a target', async () => {
  const noCsrf = await request(app).post(path).send(input).expect(403);
  expectPublicError(noCsrf, 'CSRF_HEADER_REQUIRED');
  expectPublicError(await post().set('Origin', 'https://other.example.test').send(input).expect(403), 'UNTRUSTED_ORIGIN');
  expectPublicError(await post(null).send(input).expect(401), 'AUTH_REQUIRED');
  query.mockResolvedValueOnce({ rows: [] });
  expectPublicError(await post().send(input).expect(401), 'SESSION_INVALID');
  query.mockResolvedValueOnce({ rows: [{ ...owner, isEmailVerified: false }] });
  expectPublicError(await post().send(input).expect(403), 'EMAIL_NOT_VERIFIED');
  expect(resolve4).not.toHaveBeenCalled();
  expect(connect).not.toHaveBeenCalled();
});

it('rejects deletion at the collection path and uses the shared JSON body size limit', async () => {
  await request(app).delete(path).expect(404);
  const response = await post().send({ ...input, name: 'sensitive-name'.repeat(10_000) }).expect(413);
  expectPublicError(response, 'PAYLOAD_TOO_LARGE', null);
  expect(response.headers['cache-control']).toBe('no-store');
  expect(response.text + logs.join('')).not.toContain('sensitive-name');
  expect(query).not.toHaveBeenCalled();
});

it('rejects prohibited targets and temporary DNS errors without exposing destination details', async () => {
  resolve4.mockResolvedValueOnce(['10.24.3.17']);
  const unsafe = await post().send(input).expect(400);
  expectPublicError(unsafe, 'MONITOR_TARGET_NOT_ALLOWED');
  resolve6.mockRejectedValueOnce(Object.assign(new Error('resolver-only-credential'), { code: 'ESERVFAIL' }));
  const failure = await post().send(input).expect(503);
  expectPublicError(failure, 'MONITOR_DNS_UNAVAILABLE');
  expect(unsafe.text + failure.text + logs.join('')).not.toMatch(/10\.24\.3\.17|resolver-only-credential|fixture-private-query/);
  expect(connect).not.toHaveBeenCalled();
});

it.each([
  ['owner removed', { rows: [] }, 401, 'SESSION_INVALID'],
  ['verification removed', { rows: [{ isEmailVerified: false }] }, 403, 'EMAIL_NOT_VERIFIED'],
])('rechecks the account under the transaction lock when %s', async (_reason, ownerResult, status, code) => {
  transactionQuery.mockResolvedValueOnce({}).mockResolvedValueOnce(ownerResult);
  expectPublicError(await post().send(input).expect(status), code);
  expect(transactionQuery.mock.lastCall).toEqual(['ROLLBACK']);
  expect(transactionQuery).toHaveBeenCalledTimes(3);
  expect(release).toHaveBeenCalledExactlyOnceWith(false);
});

it('checks the owner quota after the row lock and rolls back without inserting', async () => {
  transactionQuery.mockResolvedValueOnce({}).mockResolvedValueOnce({ rows: [owner] })
    .mockResolvedValueOnce({ rows: [{ count: 2 }] });
  expectPublicError(await post().send(input).expect(409), 'MONITOR_LIMIT_REACHED');
  expect(transactionQuery.mock.calls[2]).toEqual([expect.stringContaining('WHERE user_id = $1'), [owner.id]]);
  expect(transactionQuery.mock.lastCall).toEqual(['ROLLBACK']);
  expect(transactionQuery).toHaveBeenCalledTimes(4);
  expect(release).toHaveBeenCalledExactlyOnceWith(false);
});

it.each([false, true])('safely handles insert failure and releases the client, rollback fails=%s', async (rollbackFails) => {
  transactionQuery.mockImplementation(async (sql) => {
    if (sql.includes('FOR NO KEY UPDATE')) return { rows: [owner] };
    if (sql.includes('count(*)')) return { rows: [{ count: 0 }] };
    if (sql.includes('INSERT INTO') || (sql === 'ROLLBACK' && rollbackFails)) {
      throw new Error('private-database-diagnostic');
    }
    return { rows: [] };
  });
  const response = await post().send(input).expect(500);
  expectPublicError(response, 'INTERNAL_SERVER_ERROR');
  expect(transactionQuery.mock.lastCall).toEqual(['ROLLBACK']);
  expect(release).toHaveBeenCalledExactlyOnceWith(rollbackFails);
  expect(response.text + logs.join('')).not.toMatch(/private-database-diagnostic|fixture-private-query|INSERT INTO/);
});

it('limits creation attempts per authenticated account independently of the direct peer', async () => {
  for (let i = 0; i < 20; i += 1) await post().send({}).expect(400);
  const response = await post().send(input).expect(429);
  expectPublicError(response, 'RATE_LIMITED');
  expect(Number(response.headers['retry-after'])).toBeGreaterThan(0);
  expect(query).toHaveBeenCalledTimes(21);
  await post(otherOwner).send(input).expect(201);
  expect(transactionQuery.mock.calls[5][1][0]).toBe(otherOwner);
});

it('limits the direct peer before authentication and ignores forwarded IPs', async () => {
  for (let i = 0; i < 30; i += 1) await post(null).send(input).expect(401);
  const response = await post().set('X-Forwarded-For', '192.0.2.10').set('Forwarded', 'for=192.0.2.11')
    .send(input).expect(429);
  expectPublicError(response, 'RATE_LIMITED');
  expect(Number(response.headers['retry-after'])).toBeGreaterThan(0);
  expect(query).not.toHaveBeenCalled();
  expect(resolve4).not.toHaveBeenCalled();
});

it('bounds total creation attempts before consuming keyed capacity', async () => {
  for (let i = 0; i < 120; i += 1) {
    if (i % 30 === 0) await monitorCreationLimits.ip.resetKey('127.0.0.1');
    await post(null).send({}).expect(401);
  }
  await monitorCreationLimits.ip.resetKey('127.0.0.1');
  const response = await post().send(input).expect(429);
  expectPublicError(response, 'RATE_LIMITED');
  expect(Number(response.headers['retry-after'])).toBeGreaterThan(0);
  expect(query).not.toHaveBeenCalled();
});
