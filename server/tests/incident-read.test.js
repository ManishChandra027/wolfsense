import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { beforeEach, expect, it, vi } from 'vitest';
import app from '../src/app.js';
import { monitorReadLimits } from '../src/middleware/monitor-rate-limit.middleware.js';
import { readOwnerIncidents } from '../src/repositories/incident.repository.js';
import { listOwnerIncidents } from '../src/services/incident.service.js';
import { signAccessToken } from '../src/utils/token.js';

const { query, logs } = vi.hoisted(() => ({ query: vi.fn(), logs: [] }));
vi.mock('../src/config/env.js', () => ({ env: {
  NODE_ENV: 'test', LOG_LEVEL: 'info', ACCESS_TOKEN_SECRET: '23'.repeat(32), AUTH_TRUSTED_ORIGINS: [],
} }));
vi.mock('../src/config/logger.js', async (original) => {
  const { createLogger } = await original();
  return { logger: createLogger('info', { write: (line) => logs.push(line) }) };
});
vi.mock('../src/db/index.js', () => ({ getPool: () => ({ query }), verifyDatabaseConnection: vi.fn() }));

const path = '/api/v1/incidents';
const monitorId = randomUUID();
const incident = { id: randomUUID(), monitorId, monitorName: 'Private fixture', targetRevision: 2,
  status: 'OPEN', startedAt: '2026-12-09T01:02:03.000007Z', endedAt: null, endReason: null, isHistorical: false };
let owner, rows;
const get = (search = '') => request(app).get(path + search).set('Cookie', 'accessToken=' + signAccessToken(owner, randomUUID()));

beforeEach(async () => {
  owner = randomUUID();
  rows = [];
  logs.length = 0;
  query.mockReset().mockImplementation(async (sql) => sql.includes('JOIN public.users')
    ? { rows: [{ id: owner, isEmailVerified: true }] } : { rows });
  await Promise.all([monitorReadLimits.process.resetKey('monitor read'), monitorReadLimits.ip.resetKey('127.0.0.1')]);
});

it('checks authentication and verification before reading incidents', async () => {
  await request(app).get(path).expect(401).expect('Cache-Control', 'no-store');
  query.mockResolvedValueOnce({ rows: [{ id: owner, isEmailVerified: false }] });
  expect((await get().expect(403).expect('Cache-Control', 'no-store')).body.code).toBe('EMAIL_NOT_VERIFIED');
  expect(query).toHaveBeenCalledTimes(1);
});

it('returns a private default page and uses the shared read budget', async () => {
  rows = [incident];
  const response = await get().expect(200).expect('Cache-Control', 'no-store');
  expect(response.body).toEqual({ success: true, message: 'Incidents retrieved successfully.',
    data: { incidents: rows, pagination: { limit: 20, hasMore: false, nextCursor: null } } });
  expect(query.mock.lastCall[1]).toEqual([owner, 21]);
  expect(await monitorReadLimits.account.getKey(owner)).toMatchObject({ totalHits: 1 });
  expect(logs.join('')).not.toContain(incident.monitorName);
});

it('distinguishes an empty account, an empty filtered page and a missing monitor', async () => {
  await expect(listOwnerIncidents(owner, { limit: 20 })).resolves.toMatchObject({ incidents: [] });
  await expect(listOwnerIncidents(owner, { limit: 20, monitorId })).rejects.toMatchObject({ code: 'MONITOR_NOT_FOUND' });
  rows = [{ id: null }];
  await expect(listOwnerIncidents(owner, { limit: 20, monitorId })).resolves.toEqual({
    incidents: [], pagination: { limit: 20, hasMore: false, nextCursor: null },
  });
});

it('binds owner, filters and precise keyset boundary in one read', async () => {
  await readOwnerIncidents(owner, { monitorId, limit: 50, status: 'OPEN', cursor: incident });
  expect(query).toHaveBeenCalledTimes(1);
  const [sql, values] = query.mock.lastCall;
  expect(values).toEqual([owner, 51, 'OPEN', incident.startedAt, incident.id, monitorId]);
  expect(sql).toContain('i.monitor_id = m.id AND i.status = $3');
  expect(sql).toContain('(i.started_at, i.id) < ($4::timestamptz, $5::uuid)');
  expect(sql).toContain('WHERE m.user_id = $1 AND m.id = $6');
  expect(sql).toContain('ORDER BY i.started_at DESC, i.id DESC LIMIT $2');
  expect(sql).not.toMatch(/OFFSET|INSERT|UPDATE|DELETE|target_url|SELECT \*/i);
});

it.each(['limit=0', 'limit=51', 'limit=01', 'limit=1.5', 'limit=1&limit=2', 'status=open',
  'status=UP', 'status=OPEN&status=RESOLVED', 'monitorId=bad', 'monitorId=', 'userId=private-value',
])('rejects %s before reading incidents', async (search) => {
  const response = await get('?' + search).expect(400).expect('Cache-Control', 'no-store');
  expect(response.body.code).toBe('VALIDATION_ERROR');
  expect(query).toHaveBeenCalledTimes(1);
  expect(logs.join('')).not.toContain('private-value');
});

it.each(['', '!', 'e30', 'a'.repeat(289)])('rejects malformed cursor %s', async (cursor) => {
  expect((await get('?cursor=' + cursor).expect(400)).body.code).toBe('INVALID_INCIDENT_CURSOR');
  expect(query).toHaveBeenCalledTimes(1);
});

it('uses the last visible row and binds canonical filters independently of page size', async () => {
  rows = [incident, { ...incident, id: randomUUID() }];
  const filters = '?monitorId=' + monitorId + '&status=OPEN';
  const page = (await get(filters + '&limit=1').expect(200)).body.data;
  expect(page.incidents).toEqual([incident]);
  expect(page.pagination.hasMore).toBe(true);
  const cursor = page.pagination.nextCursor;
  rows = [{ id: null }];
  await get(filters.replace(monitorId, monitorId.toUpperCase()) + '&limit=50&cursor=' + cursor).expect(200);
  expect(query.mock.lastCall[1]).toEqual([owner, 51, 'OPEN', incident.startedAt, incident.id, monitorId]);
  for (const prefix of ['?', '?status=OPEN&', filters.replace('OPEN', 'CANCELLED') + '&',
    filters.replace(monitorId, randomUUID()) + '&']) {
    expect((await get(prefix + 'cursor=' + cursor).expect(400)).body.code).toBe('INVALID_INCIDENT_CURSOR');
  }
  expect(logs.join('')).not.toContain(cursor);
  expect(logs.join('')).not.toContain(monitorId);
});

it('uses the shared account cap and sends a safe retry interval', async () => {
  const cookie = 'accessToken=' + signAccessToken(owner, randomUUID());
  for (let n = 0; n < 180; n++) await request(app).get(path).set('Cookie', cookie).expect(200);
  const response = await get().expect(429).expect('Cache-Control', 'no-store');
  expect(response.body.code).toBe('RATE_LIMITED');
  expect(Number(response.headers['retry-after'])).toBeGreaterThan(0);
  expect(query.mock.calls.filter(([sql]) => sql.includes('public.incidents'))).toHaveLength(180);
});
