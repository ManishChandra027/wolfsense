import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { beforeEach, expect, it, vi } from 'vitest';
import app from '../src/app.js';
import { monitorReadLimits } from '../src/middleware/monitor-rate-limit.middleware.js';
import { checkMonitorTarget } from '../src/services/health-check.service.js';
import { signAccessToken } from '../src/utils/token.js';

const { query, logs } = vi.hoisted(() => ({ query: vi.fn(), logs: [] }));
vi.mock('../src/config/env.js', () => ({ env: {
  NODE_ENV: 'test', LOG_LEVEL: 'info', ACCESS_TOKEN_SECRET: '27'.repeat(32),
  AUTH_TRUSTED_ORIGINS: [], MONITOR_EXECUTION_ENABLED: false, MONITOR_SCHEDULER_ENABLED: false,
} }));
vi.mock('../src/config/logger.js', async (original) => {
  const { createLogger } = await original();
  return { logger: createLogger('info', { write: (line) => logs.push(line) }) };
});
vi.mock('../src/db/index.js', () => ({ getPool: () => ({ query }), verifyDatabaseConnection: vi.fn() }));
vi.mock('../src/services/health-check.service.js', () => ({ checkMonitorTarget: vi.fn() }));

const monitorId = randomUUID();
const url = '/api/v1/monitors/' + monitorId + '/checks';
const from = '2026-12-06T10:00:00.000007Z';
const to = '2026-12-07T10:00:00.000007Z';
const check = { id: randomUUID(), monitorId, source: 'SCHEDULED', outcome: 'UP', statusCode: 200,
  responseTimeMs: 0, durationMs: 1, failureCode: null, checkedAt: '2026-12-07T09:59:59.123456Z', isHistorical: false };
let owner, verified, rows;

function get(search = '', userId = owner, path = url) {
  const call = request(app).get(path + search);
  if (userId) call.set('Cookie', 'accessToken=' + signAccessToken(userId, randomUUID()));
  return call;
}

beforeEach(async () => {
  owner = randomUUID();
  verified = true;
  rows = [{ targetRevision: 2, from, to, check: null }];
  logs.length = 0;
  query.mockReset().mockImplementation(async (sql, params) => {
    if (sql.text) return { rows: sql.values[0] === owner && sql.values[1] === monitorId ? rows : [] };
    if (sql.includes('JOIN public.users')) return { rows: [{ id: params[1], isEmailVerified: verified }] };
    return { rows: [] };
  });
  vi.mocked(checkMonitorTarget).mockClear();
  await Promise.all([monitorReadLimits.process.resetKey('monitor read'), monitorReadLimits.ip.resetKey('127.0.0.1')]);
});

it('requires authentication and verification and uses no-store even on errors', async () => {
  verified = false;
  await get('', null).expect(401).expect('Cache-Control', 'no-store');
  expect((await get().expect(403).expect('Cache-Control', 'no-store')).body.code).toBe('EMAIL_NOT_VERIFIED');
  expect(query.mock.calls.some(([sql]) => sql.text)).toBe(false);
});

it('distinguishes an empty owned page from missing and foreign monitors', async () => {
  const response = await get().expect(200).expect('Cache-Control', 'no-store');
  expect(response.body.data).toEqual({ checks: [], pagination: { limit: 20, hasMore: false, nextCursor: null }, targetRevision: 2, range: '24h', from, to });
  expect(response.headers['x-request-id']).toBeTruthy();
  const foreign = await get('', randomUUID()).expect(404);
  const missing = await get('', owner, '/api/v1/monitors/' + randomUUID() + '/checks').expect(404);
  expect(foreign.body).toMatchObject({ code: 'MONITOR_NOT_FOUND', message: 'Monitor not found.' });
  expect(missing.body).toMatchObject({ code: foreign.body.code, message: foreign.body.message });
  expect(checkMonitorTarget).not.toHaveBeenCalled();
});

it.each([
  ['', 24, 21, true, []],
  ['?range=7d&outcome=DOWN&source=MANUAL&revision=all&limit=50', 168, 51, false, ['DOWN', 'MANUAL']],
  ['?range=30d&outcome=UNKNOWN&source=SCHEDULED&limit=1', 720, 2, true, ['UNKNOWN', 'SCHEDULED']],
  ['?outcome=UP', 24, 21, true, ['UP']],
])('parameterizes filters and applies a half-open window (%s)', async (search, hours, size, current, filters) => {
  await get(search).expect(200);
  const [{ text, values }] = query.mock.lastCall;
  expect(values).toEqual([owner, monitorId, hours, size, ...filters]);
  expect(text).toContain('c.checked_at >= w.start_at AND c.checked_at < w.end_at');
  expect(text).toContain('statement_timestamp()');
  expect(text.includes('AND c.target_revision = m.target_revision')).toBe(current);
  expect(text).toContain('ORDER BY c.checked_at DESC, c.id DESC LIMIT $4');
  expect(text).not.toMatch(/OFFSET|INSERT|UPDATE|DELETE/i);
});

it.each([
  'range=2d', 'range=24h&range=24h', 'source=manual', 'source%5B%5D=MANUAL', 'outcome%5Bvalue%5D=UP',
  'outcome=UP&outcome=DOWN', 'outcome=', 'revision=2', 'ownerId=private', 'limit=0', 'limit=51', 'limit=1.2',
  'cursor=abc&cursor=abc', 'cursor=private!', 'cursor=', 'cursor=' + 'a'.repeat(449),
])('rejects unsafe query input (%#) without reading history', async (search) => {
  const response = await get('?' + search).expect(400);
  expect(['VALIDATION_ERROR', 'INVALID_HISTORY_CURSOR']).toContain(response.body.code);
  expect(JSON.stringify(response.body)).not.toContain('private');
  expect(query.mock.calls.some(([sql]) => sql.text)).toBe(false);
});

it('keeps exact microseconds and UUID, bounds the page, and rejects stale or incompatible cursors', async () => {
  rows = [check, { ...check, id: randomUUID(), checkedAt: '2026-12-07T09:59:59.123455Z' }]
    .map((item) => ({ targetRevision: 2, from, to, check: item }));
  const first = (await get('?limit=1').expect(200)).body.data;
  expect(first.checks).toEqual([check]);
  const cursor = first.pagination.nextCursor;
  const second = '?cursor=' + cursor + '&limit=1';
  await get(second).expect(200);
  const [{ text, values }] = query.mock.lastCall;
  expect(text).toContain('(c.checked_at, c.id) < ($6::timestamptz, $7::uuid)');
  expect(values).toEqual([owner, monitorId, 24, 2, 2, check.checkedAt, check.id]);
  expect((await get(second + '&revision=all').expect(400)).body.code).toBe('INVALID_HISTORY_CURSOR');
  expect((await get(second + '&source=MANUAL').expect(400)).body.code).toBe('INVALID_HISTORY_CURSOR');
  await get(second, owner, '/api/v1/monitors/' + randomUUID() + '/checks').expect(400);
  await get(second, randomUUID()).expect(404);
  rows = [{ targetRevision: 3, from, to, check: null }];
  expect((await get(second).expect(409)).body.code).toBe('STALE_HISTORY_CURSOR');
  const completed = logs.join('');
  expect(completed).toContain('/api/v1/monitors/:monitorId/checks');
  expect(completed).not.toContain(cursor);
});

it('preserves historical observations and uses shared read limits and safe errors', async () => {
  rows = [{ targetRevision: 2, from, to, check: { ...check, isHistorical: true } }];
  expect((await get('?revision=all').expect(200)).body.data.checks[0].isHistorical).toBe(true);
  query.mockImplementation(async (sql, params) => {
    if (sql.text) throw new Error('private history failure');
    return { rows: [{ id: params[1], isEmailVerified: true }] };
  });
  const failed = await get().expect(500);
  expect(JSON.stringify(failed.body) + logs.join('')).not.toContain('private history failure');
  expect(await monitorReadLimits.account.getKey(owner)).toMatchObject({ totalHits: 2 });
});

it('returns a safe Retry-After when the shared account read allowance is spent', async () => {
  const cookie = 'accessToken=' + signAccessToken(owner, randomUUID());
  for (let index = 0; index < 180; index += 1) {
    await request(app).get(url).set('Cookie', cookie).expect(200);
  }
  const limited = await request(app).get(url).set('Cookie', cookie).expect(429).expect('Cache-Control', 'no-store');
  expect(limited.body.code).toBe('RATE_LIMITED');
  expect(Number(limited.headers['retry-after'])).toBeGreaterThan(0);
  expect(query.mock.calls.filter(([sql]) => sql.text)).toHaveLength(180);
});
