import request from 'supertest';
import { beforeEach, expect, it, vi } from 'vitest';
import app from '../src/app.js';
import { monitorCreationLimits, monitorReadLimits } from '../src/middleware/monitor-rate-limit.middleware.js';
import { signAccessToken } from '../src/utils/token.js';

const { query, connect, resolver, logs } = vi.hoisted(() => ({
  query: vi.fn(), connect: vi.fn(), resolver: vi.fn(), logs: [],
}));

vi.mock('node:dns/promises', () => ({ default: { Resolver: resolver } }));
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
  getPool: () => ({ query, connect }), verifyDatabaseConnection: vi.fn(),
}));

const path = '/api/v1/monitors';
const detailPattern = `${path}/:monitorId`;
const owner = { id: 'a5ec5cc0-11d2-4d71-b05f-70cedc77d159', isEmailVerified: true };
const sessionId = '620da947-6b19-4d3f-bc17-884e4f67a960';
const timestamp = new Date('2026-01-01T02:03:04.123Z');
const monitor = {
  id: '620da947-6b19-4d3f-bc17-884e4f67a961', name: 'Private monitor fixture',
  targetUrl: 'https://saved-unavailable.example.test/health?test=private-query',
  intervalSeconds: 300, isActive: true, createdAt: timestamp, updatedAt: timestamp,
};
const publicMonitor = { ...monitor, createdAt: timestamp.toISOString(), updatedAt: timestamp.toISOString() };
const firstRow = { ...monitor, cursorCreatedAt: '2026-01-01T02:03:04.123999Z' };
const secondRow = {
  ...firstRow, id: '620da947-6b19-4d3f-bc17-884e4f67a962', cursorCreatedAt: '2026-01-01T02:03:04.123456Z',
};
const thirdRow = { ...secondRow, id: '620da947-6b19-4d3f-bc17-884e4f67a960' };
const cursorPayload = { v: 1, createdAt: secondRow.cursorCreatedAt, id: secondRow.id, isActive: null };
const encode = (data) => Buffer.from(JSON.stringify(data)).toString('base64url');

function get(endpoint = path, userId = owner.id) {
  const call = request(app).get(endpoint);
  return userId ? call.set('Cookie', `accessToken=${signAccessToken(userId, sessionId)}`) : call;
}

function readError(response, code, route = path) {
  const requestId = response.headers['x-request-id'];
  expect(response.headers['cache-control']).toBe('no-store');
  expect(requestId).toMatch(/^[a-f0-9-]{36}$/);
  expect(response.body).toMatchObject({ success: false, code, requestId });
  expect(logs.map(JSON.parse).find((entry) => entry.requestId === requestId))
    .toMatchObject({ path: route, statusCode: response.status, code });
}

beforeEach(async () => {
  await Promise.all(Object.entries({
    'monitor read': monitorReadLimits, 'monitor creation': monitorCreationLimits,
  }).flatMap(([action, limits]) => [
    limits.process.resetKey(action), limits.ip.resetKey('127.0.0.1'), limits.account.resetKey(owner.id),
  ]));
  logs.length = 0;
  resolver.mockReset();
  connect.mockReset();
  query.mockReset().mockImplementation(async (sql) =>
    sql.includes('JOIN public.users') ? { rows: [owner] } : { rows: sql.includes('count(*)') ? [{ count: 0 }] : [] });
});

it('returns an empty owner-scoped page with the default limit and an authenticated, read-only query', async () => {
  const response = await get().expect(200);
  expect(response.headers['cache-control']).toBe('no-store');
  expect(response.body).toEqual({
    success: true, message: 'Monitors retrieved successfully.',
    data: { usage: { used: 0, limit: 2 }, monitors: [], pagination: { limit: 10, hasMore: false, nextCursor: null } },
  });
  expect(query).toHaveBeenCalledTimes(3);
  const [sql, values] = query.mock.calls.at(-2);
  expect(sql).toMatch(/WHERE user_id = \$1\s+ORDER BY created_at DESC, id DESC LIMIT \$2/);
  expect(sql).not.toMatch(/count\(|offset |FOR UPDATE|SELECT \*/i);
  expect(values).toEqual([owner.id, 11]);
  expect(connect).not.toHaveBeenCalled();
  expect(resolver).not.toHaveBeenCalled();
});

it('builds the cursor from the last returned row with exact microseconds and applies the next boundary as SQL parameters', async () => {
  query.mockResolvedValueOnce({ rows: [owner] }).mockResolvedValueOnce({ rows: [firstRow, secondRow, thirdRow] })
    .mockResolvedValueOnce({ rows: [{ count: 3 }] })
    .mockResolvedValueOnce({ rows: [owner] }).mockResolvedValueOnce({ rows: [thirdRow] })
    .mockResolvedValueOnce({ rows: [{ count: 3 }] });
  const page = await get(`${path}?limit=2`).expect(200);
  const { monitors, pagination } = page.body.data;
  expect(monitors).toEqual([publicMonitor, { ...publicMonitor, id: secondRow.id }]);
  expect(pagination).toEqual({ limit: 2, hasMore: true, nextCursor: encode(cursorPayload) });
  expect(query.mock.calls[1][0]).toContain(`to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`);
  expect(query.mock.calls[1][1]).toEqual([owner.id, 3]);
  const next = await get(`${path}?limit=2&cursor=${pagination.nextCursor}`).expect(200);
  expect(next.body.data).toEqual({
    usage: { used: 3, limit: 2 }, monitors: [{ ...publicMonitor, id: thirdRow.id }], pagination: { limit: 2, hasMore: false, nextCursor: null },
  });
  expect(query.mock.calls.at(-2)).toEqual([
    expect.stringContaining('WHERE user_id = $1 AND (created_at, id) < ($2::timestamptz, $3::uuid)'),
    [owner.id, secondRow.cursorCreatedAt, secondRow.id, 3],
  ]);
  expect(query.mock.calls.at(-2)[0]).not.toContain(secondRow.cursorCreatedAt);
  expect(query.mock.calls.at(-2)[0]).not.toContain(secondRow.id);
  expect(logs.join('')).not.toContain(pagination.nextCursor);
  expect(resolver).not.toHaveBeenCalled();
});

it.each([true, false])('filters isActive=%s and binds the same context to the cursor', async (isActive) => {
  query.mockResolvedValueOnce({ rows: [owner] })
    .mockResolvedValueOnce({ rows: [{ ...firstRow, isActive }, { ...secondRow, isActive }] });
  const page = await get(`${path}?limit=1&isActive=${isActive}`).expect(200);
  expect(page.body.data.monitors).toEqual([{ ...publicMonitor, isActive }]);
  const cursor = page.body.data.pagination.nextCursor;
  expect(cursor).toBe(encode({ ...cursorPayload, createdAt: firstRow.cursorCreatedAt, id: firstRow.id, isActive }));
  expect(query.mock.calls.at(-2)).toEqual([expect.stringContaining('is_active = $2'), [owner.id, isActive, 2]]);
  await get(`${path}?limit=20&isActive=${isActive}&cursor=${cursor}`).expect(200);
  expect(query.mock.calls.at(-2)).toEqual([
    expect.stringContaining('is_active = $2 AND (created_at, id) < ($3::timestamptz, $4::uuid)'),
    [owner.id, isActive, firstRow.cursorCreatedAt, firstRow.id, 21],
  ]);
});

it.each([
  ['limit=0', 'limit'], ['limit=21', 'limit'], ['limit=-1', 'limit'], ['limit=1.0', 'limit'],
  ['limit=1.5', 'limit'], ['limit=+5', 'limit'], ['limit=01', 'limit'], ['limit=2e1', 'limit'],
  ['limit=', 'limit'], ['limit=1&limit=2', 'limit'], ['limit%5B%5D=1', 'query'], ['limit%5Bn%5D=1', 'query'],
  ['ownerId=private-owner-value', 'query'], ['offset=1', 'query'], ['isActive=TRUE', 'isActive'],
  ['isActive=1', 'isActive'], ['isActive=', 'isActive'], ['isActive=true&isActive=false', 'isActive'],
  ['cursor=a&cursor=b', 'cursor'], ['cursor%5B%5D=a', 'query'],
])('rejects invalid list parameter %s before consulting the monitor table', async (search, field) => {
  const response = await get(`${path}?${search}`).expect(400);
  readError(response, 'VALIDATION_ERROR');
  expect(response.body.details).toEqual([{ field, message: expect.any(String) }]);
  expect(response.text + logs.join('')).not.toContain('private-owner-value');
  expect(query).toHaveBeenCalledTimes(1);
});

it.each([
  '', 'a', 'AA=', 'AA+', 'AA/', 'a'.repeat(257), Buffer.alloc(161).toString('base64url'),
  Buffer.from('not json').toString('base64url'), encode({ ...cursorPayload, v: 2 }),
  encode({ ...cursorPayload, createdAt: '2026-02-29T00:00:00.000000Z' }),
  encode({ ...cursorPayload, createdAt: '0000-01-01T00:00:00.000000Z' }),
  encode({ ...cursorPayload, createdAt: '2026-01-01T02:03:04.123Z' }),
  encode({ ...cursorPayload, createdAt: '2026-01-01T02:03:04.123456+00:00' }),
  encode({ ...cursorPayload, id: 'invalid-uuid' }), encode({ ...cursorPayload, isActive: true }),
  encode({ ...cursorPayload, userId: owner.id }),
  Buffer.from(JSON.stringify(cursorPayload) + ' ').toString('base64url'),
])('safely rejects an invalid or incompatible cursor', async (cursor) => {
  const response = await get(`${path}?cursor=${encodeURIComponent(cursor)}`).expect(400);
  readError(response, 'INVALID_MONITOR_CURSOR');
  if (cursor.length > 10) expect(response.text + logs.join('')).not.toContain(cursor);
  expect(query).toHaveBeenCalledTimes(1);
});

it('requires the same filter context and accepts no owner identifier from a cursor', async () => {
  const cursor = encode({ ...cursorPayload, isActive: false });
  readError(await get(`${path}?isActive=true&cursor=${cursor}`).expect(400), 'INVALID_MONITOR_CURSOR');
  await get(`${path}?isActive=false&cursor=${cursor}`).expect(200);
  expect(query.mock.calls.at(-2)[1]).toEqual([owner.id, false, secondRow.cursorCreatedAt, secondRow.id, 11]);
});

it('retrieves an owned monitor by a single scoped lookup and logs the declared route only', async () => {
  query.mockResolvedValueOnce({ rows: [owner] }).mockResolvedValueOnce({ rows: [monitor] });
  const response = await get(`${path}/${monitor.id}?trace=unrestricted-query`).expect(200);
  expect(response.headers['cache-control']).toBe('no-store');
  expect(response.body).toEqual({
    success: true, message: 'Monitor retrieved successfully.', data: { monitor: publicMonitor },
  });
  expect(query.mock.lastCall).toEqual([
    expect.stringContaining('WHERE id = $1 AND user_id = $2'), [monitor.id, owner.id],
  ]);
  expect(query).toHaveBeenCalledTimes(2);
  expect(logs.map(JSON.parse)).toContainEqual(expect.objectContaining({ path: detailPattern, statusCode: 200 }));
  expect(logs.join('')).not.toMatch(/unrestricted-query|private-query|Private monitor fixture|accessToken/);
  expect(logs.join('')).not.toContain(monitor.id);
  expect(resolver).not.toHaveBeenCalled();
});

it('uses the same response for a missing or inaccessible monitor', async () => {
  const responses = await Promise.all([
    get(`${path}/${monitor.id}`).expect(404), get(`${path}/${secondRow.id}`).expect(404),
  ]);
  for (const response of responses) {
    readError(response, 'MONITOR_NOT_FOUND', detailPattern);
    expect(response.body.message).toBe('Monitor not found.');
  }
  expect(query.mock.calls.filter(([sql]) => sql.includes('FROM public.monitors')).map(([, values]) => values))
    .toEqual(expect.arrayContaining([[monitor.id, owner.id], [secondRow.id, owner.id]]));
});

it.each(['invalid-uuid', monitor.id.replaceAll('-', ''), '{620da947-6b19-4d3f-bc17-884e4f67a961}'])(
  'rejects a malformed monitor ID before its lookup',
  async (id) => {
    const response = await get(`${path}/${encodeURIComponent(id)}`).expect(400);
    readError(response, 'VALIDATION_ERROR', detailPattern);
    expect(response.body.details).toEqual([{ field: 'monitorId', message: 'Provide a valid UUID' }]);
    expect(query).toHaveBeenCalledTimes(1);
  },
);

it('returns a safe validation error for a malformed percent-encoded monitor ID', async () => {
  const response = await get(`${path}/%E0%A4%A`).expect(400);
  expect(response.body.code).toBe('VALIDATION_ERROR');
  expect(response.headers['cache-control']).toBe('no-store');
  expect(response.text + logs.join('')).not.toContain('%E0%A4%A');
  expect(query).not.toHaveBeenCalled();
});

it.each([path, `${path}/${monitor.id}`])('requires an active session and verified email for %s', async (endpoint) => {
  const route = endpoint === path ? path : detailPattern;
  readError(await get(endpoint, null).expect(401), 'AUTH_REQUIRED', route);
  query.mockResolvedValueOnce({ rows: [] });
  readError(await get(endpoint).expect(401), 'SESSION_INVALID', route);
  query.mockResolvedValueOnce({ rows: [{ ...owner, isEmailVerified: false }] });
  readError(await get(endpoint).expect(403), 'EMAIL_NOT_VERIFIED', route);
  expect(query.mock.calls.every(([sql]) => sql.includes('s.revoked_at IS NULL'))).toBe(true);
  expect(resolver).not.toHaveBeenCalled();
});

it('keeps monitor JSON errors private before routing and leaves public liveness cache policy alone', async () => {
  const malformed = await request(app).post(path).set('Content-Type', 'application/json')
    .send('{"name":"private-parse-value"').expect(400);
  readError(malformed, 'INVALID_JSON', null);
  expect(malformed.text + logs.join('')).not.toContain('private-parse-value');
  const health = await request(app).get('/api/v1/health').expect(200);
  expect(health.headers['cache-control']).toBeUndefined();
});

it('returns a safe no-store response for monitor read database failures', async () => {
  query.mockResolvedValueOnce({ rows: [owner] }).mockRejectedValueOnce(new Error('private SQL diagnostic'));
  const response = await get().expect(500);
  readError(response, 'INTERNAL_SERVER_ERROR');
  expect(response.text + logs.join('')).not.toMatch(/private SQL diagnostic|FROM public.monitors/);
});

it('shares the read limit between detail and list without consuming creation capacity', async () => {
  for (let i = 0; i < 179; i += 1) await get().expect(200);
  await get(`${path}/${monitor.id}`).expect(404);
  const rejected = await get().expect(429);
  readError(rejected, 'RATE_LIMITED');
  expect(Number(rejected.headers['retry-after'])).toBeGreaterThan(0);
  await request(app).post(path).set('X-CSRF-Protection', '1')
    .set('Cookie', `accessToken=${signAccessToken(owner.id, sessionId)}`).send({}).expect(400);
  expect(resolver).not.toHaveBeenCalled();
});

it('bounds peer and process reads before authentication and ignores forwarded addresses', async () => {
  async function exhaust(count) {
    // Keep the exact request count while avoiding hundreds of serial socket setups.
    for (let i = 0; i < count; i += 20) {
      await Promise.all(Array.from({ length: Math.min(count - i, 20) }, () => get(path, null).expect(401)));
    }
  }
  await exhaust(300);
  const peer = await get(`${path}/${monitor.id}`, null).set('X-Forwarded-For', '192.0.2.10').expect(429);
  readError(peer, 'RATE_LIMITED', detailPattern);
  expect(Number(peer.headers['retry-after'])).toBeGreaterThan(0);
  await monitorReadLimits.ip.resetKey('127.0.0.1');
  await exhaust(299);
  await monitorReadLimits.ip.resetKey('127.0.0.1');
  readError(await get(path, null).expect(429), 'RATE_LIMITED');
  expect(query).not.toHaveBeenCalled();
});
