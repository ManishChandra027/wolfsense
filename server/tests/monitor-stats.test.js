import { randomUUID } from 'node:crypto';
import dns from 'node:dns/promises';
import request from 'supertest';
import { beforeEach, expect, it, vi } from 'vitest';
import app from '../src/app.js';
import { monitorStatsLimits } from '../src/middleware/monitor-rate-limit.middleware.js';
import { monitorStatsSql } from '../src/repositories/monitor-stats.repository.js';
import { checkMonitorTarget } from '../src/services/health-check.service.js';
import { signAccessToken } from '../src/utils/token.js';

const { query, logs } = vi.hoisted(() => ({ query: vi.fn(), logs: [] }));
vi.mock('../src/config/env.js', () => ({ env: {
  NODE_ENV: 'test', LOG_LEVEL: 'info', ACCESS_TOKEN_SECRET: '24'.repeat(32),
  AUTH_TRUSTED_ORIGINS: ['https://app.example.test'], MONITOR_EXECUTION_ENABLED: false, MONITOR_SCHEDULER_ENABLED: false,
} }));
vi.mock('../src/config/logger.js', async (original) => {
  const { createLogger } = await original();
  return { logger: createLogger('info', { write: (line) => logs.push(line) }) };
});
vi.mock('../src/db/index.js', () => ({ getPool: () => ({ query }), verifyDatabaseConnection: vi.fn() }));
vi.mock('../src/services/health-check.service.js', () => ({ checkMonitorTarget: vi.fn() }));

const statsPath = '/api/v1/monitors/stats';
const monitorPath = (id) => '/api/v1/monitors/' + id + '/stats';
const to = '2026-12-06T10:30:00.000001Z';
const from = '2026-12-05T10:30:00.000001Z';
const bucketStart = '2026-12-06T01:00:00.000000Z';
const emptyCounts = {
  totalChecks: 0, upChecks: 0, downChecks: 0, unknownChecks: 0, manualChecks: 0, scheduledChecks: 0,
  averageResponseTimeMs: null, responseSampleCount: 0,
};
const observations = (up, down, unknown, avg, samples) => ({
  totalChecks: String(up + down + unknown), upChecks: String(up), downChecks: String(down), unknownChecks: String(unknown),
  manualChecks: '0', scheduledChecks: String(up + down + unknown), averageResponseTimeMs: avg, responseSampleCount: String(samples),
});
const monitor = (latestOutcome, row = null, isActive = true) => ({
  id: randomUUID(), name: 'Private monitor name', isActive, latestOutcome, latestCheckAt: latestOutcome ? from : null,
  latestStatusCode: null, latestResponseTimeMs: null, latestFailureCode: null, metrics: row,
});
let owner;
let result;
let verified;

function get(path = statsPath, userId = owner) {
  const call = request(app).get(path);
  if (userId) call.set('Cookie', 'accessToken=' + signAccessToken(userId, randomUUID()));
  return call;
}

it('checks the expected account before reading stats and never grants access from a header alone', async () => {
  await get(statsPath, null).set('X-WolfSense-Account', owner).expect(401);
  const mismatch = await get().set('X-WolfSense-Account', randomUUID()).expect(409);
  expect(mismatch.body.code).toBe('SESSION_CHANGED');
  expect(query.mock.calls.some(([sql]) => sql === monitorStatsSql)).toBe(false);
  await get().set('X-WolfSense-Account', owner).expect('X-WolfSense-Account', owner).expect(200);
});

beforeEach(async () => {
  owner = randomUUID();
  verified = true;
  logs.length = 0;
  result = { from, to, summary: emptyCounts, monitors: [], series: [{ bucketStart, metrics: null }] };
  query.mockReset().mockImplementation(async (sql, params) => {
    if (sql.includes('count(*)::integer AS count FROM public.monitors')) return { rows: [{ count: 0 }] };
    if (sql === monitorStatsSql) return { rows: [params[0] === owner ? result : { ...result, monitors: [] }] };
    if (sql.includes('JOIN public.users')) return { rows: [{ id: params[1], isEmailVerified: verified }] };
    return { rows: [] };
  });
  vi.mocked(checkMonitorTarget).mockClear();
  await Promise.all([
    monitorStatsLimits.process.resetKey('monitor statistics'),
    monitorStatsLimits.ip.resetKey('127.0.0.1'),
  ]);
});

it('uses the static route and the default window without requiring CSRF or triggering monitoring', async () => {
  const lookup = vi.spyOn(dns, 'Resolver');
  try {
    const response = await get().expect(200);
    expect(response.headers['cache-control']).toBe('no-store');
    expect(response.headers['x-request-id']).toBeTruthy();
    expect(response.body.data).toMatchObject({
      range: '24h', from, to, bucketInterval: '15m', monitors: [],
      summary: { ...emptyCounts, uptimePercentage: null, pendingMonitors: 0, totalMonitors: 0 },
      series: [{ bucketStart, totalChecks: 0, uptimePercentage: null, averageResponseTimeMs: null, responseSampleCount: 0 }],
    });
    expect(query).toHaveBeenLastCalledWith(monitorStatsSql, [owner, null, 24, 15, 30]);
    expect(checkMonitorTarget).not.toHaveBeenCalled();
    expect(lookup).not.toHaveBeenCalled();
  } finally {
    lookup.mockRestore();
  }
});

it.each([
  ['1h', 1, 1, '1m'], ['24h', 24, 15, '15m'], ['7d', 168, 60, '1h'], ['30d', 720, 360, '6h'],
])('accepts %s on both routes', async (range, hours, bucket, interval) => {
  const item = monitor(null);
  result.monitors = [item];
  for (const [path, id] of [[statsPath, null], [monitorPath(item.id), item.id]]) {
    const response = await get(path + '?range=' + range).expect(200);
    expect(response.body.data.range).toBe(range);
    expect(response.body.data.bucketInterval).toBe(interval);
    expect(query).toHaveBeenLastCalledWith(monitorStatsSql, [owner, id, hours, bucket, 30]);
  }
});

it.each([
  'range=1d', 'range=', 'range=24h&range=7d', 'range=7d&range=7d', 'range%5B%5D=24h',
  'range%5Bfrom%5D=24h', 'ownerId=private', 'from=private', 'timezone=private',
])('rejects invalid or unexpected query fields (%#)', async (search) => {
  const response = await get(statsPath + '?' + search).expect(400);
  expect(response.body.code).toBe('VALIDATION_ERROR');
  expect(JSON.stringify(response.body)).not.toContain('private');
  expect(query.mock.calls.some(([sql]) => sql === monitorStatsSql)).toBe(false);
});

it('requires an authenticated and verified account on both routes', async () => {
  verified = false;
  for (const path of [statsPath, monitorPath(randomUUID())]) {
    await get(path, null).expect(401);
    expect((await get(path).expect(403)).body.code).toBe('EMAIL_NOT_VERIFIED');
  }
  expect(query.mock.calls.some(([sql]) => sql === monitorStatsSql)).toBe(false);
});

it('reuses the monitor UUID validator and hides nonexistent and foreign monitors equally', async () => {
  await get(monitorPath('invalid')).expect(400);
  const item = monitor(null);
  result.monitors = [item];
  const response = await get(monitorPath(item.id), randomUUID()).expect(404);
  expect(response.body).toMatchObject({ code: 'MONITOR_NOT_FOUND', message: 'Monitor not found.' });
  result.monitors = [];
  const missing = await get(monitorPath(randomUUID())).expect(404);
  expect(missing.body.code).toBe(response.body.code);
  expect(missing.body.message).toBe(response.body.message);
});

it('distinguishes configuration, latest outcome and weighted window metrics', async () => {
  const up = monitor('UP', observations(9, 0, 0, 0, 9));
  const down = monitor('DOWN', observations(0, 1, 0, 100, 1));
  const unknown = monitor('UNKNOWN', observations(0, 0, 1, null, 0));
  const pending = monitor(null);
  const paused = monitor('DOWN', observations(0, 1, 0, null, 0), false);
  result.monitors = [up, down, unknown, pending, paused];
  result.summary = { ...observations(9, 2, 1, '10', 10), manualChecks: '2', scheduledChecks: '10' };
  result.series = [
    { bucketStart: '2026-12-06T00:00:00.000000Z', metrics: null },
    { bucketStart, metrics: observations(9, 2, 1, '10', 10) },
  ];
  const { data } = (await get().expect(200)).body;
  expect(data.summary).toEqual({
    totalMonitors: 5, activeMonitors: 4, pausedMonitors: 1, upMonitors: 1, downMonitors: 1,
    unknownMonitors: 1, pendingMonitors: 1, totalChecks: 12, upChecks: 9, downChecks: 2, unknownChecks: 1,
    uptimePercentage: 81.82, manualChecks: 2, scheduledChecks: 10, averageResponseTimeMs: 10, responseSampleCount: 10,
  });
  expect(data.monitors[0]).toMatchObject({ totalChecks: 9, upChecks: 9, downChecks: 0, unknownChecks: 0 });
  expect(data.monitors[2]).toMatchObject({ totalChecks: 1, upChecks: 0, downChecks: 0, unknownChecks: 1 });
  expect(data.monitors[3]).toMatchObject({ totalChecks: 0, upChecks: 0, downChecks: 0, unknownChecks: 0 });
  expect(data.monitors.map(({ uptimePercentage, averageResponseTimeMs }) => [uptimePercentage, averageResponseTimeMs]))
    .toEqual([[100, 0], [0, 100], [null, null], [null, null], [0, null]]);
  expect(data.series.map(({ totalChecks, uptimePercentage }) => [totalChecks, uptimePercentage])).toEqual([[0, null], [12, 81.82]]);
  expect(JSON.stringify(data)).not.toMatch(/targetRevision|targetUrl|userId|nextCheckAt/);
});

it('exposes the latest safe details for an owned monitor, including a zero-millisecond response', async () => {
  result.monitors = [{
    ...monitor('DOWN'), latestStatusCode: 502, latestResponseTimeMs: 0, latestFailureCode: 'HTTP_STATUS_ERROR',
  }];
  const { data } = (await get(monitorPath(result.monitors[0].id)).expect(200)).body;
  expect(data.monitor).toMatchObject({ latestOutcome: 'DOWN', latestStatusCode: 502, latestResponseTimeMs: 0,
    latestFailureCode: 'HTTP_STATUS_ERROR', latestCheckAt: from });
  expect(data.summary).toMatchObject({ totalChecks: 0, averageResponseTimeMs: null, uptimePercentage: null });
  expect(data.monitors).toBeUndefined();
});

it('returns an owned empty monitor and null latest fields', async () => {
  const item = monitor(null);
  result.monitors = [item];
  const { data } = (await get(monitorPath(item.id)).expect(200)).body;
  expect(data.schedulerStatus).toBe('unavailable');
  expect(data.monitor).toEqual({
    id: item.id, name: item.name, isActive: true, latestOutcome: null, latestCheckAt: null,
    latestStatusCode: null, latestResponseTimeMs: null, latestFailureCode: null,
  });
  expect(data.summary).toMatchObject({ ...emptyCounts, uptimePercentage: null });
});

it('rounds a half-hundredth of a percentage point correctly', async () => {
  result.summary = observations(57, 743, 0, null, 0);
  const { data } = (await get().expect(200)).body;
  expect(data.summary.uptimePercentage).toBe(7.13);
});

it('uses separate analytics limits and keeps Retry-After and private cache headers', async () => {
  for (let count = 0; count < 40; count += 1) await get().expect(200);
  const response = await get(monitorPath(randomUUID())).expect(429);
  expect(response.body.code).toBe('RATE_LIMITED');
  expect(Number(response.headers['retry-after'])).toBeGreaterThan(0);
  expect(response.headers['cache-control']).toBe('no-store');
  await get('/api/v1/monitors').expect(200);
});

it('returns a safe database failure and logs only the declared path', async () => {
  query.mockImplementation(async (sql, params) => {
    if (sql === monitorStatsSql) throw new Error('private database credentials and https://private.example.test');
    return { rows: [{ id: params[1], isEmailVerified: true }] };
  });
  const response = await get(statsPath + '?range=30d').expect(500);
  expect(response.body.code).toBe('INTERNAL_SERVER_ERROR');
  expect(response.headers['cache-control']).toBe('no-store');
  expect(logs.join('')).toContain('"/api/v1/monitors/stats"');
  expect(logs.join('')).not.toMatch(/credentials|private\.example|Private monitor name|range=30d/);
});

it('refuses numeric values that cannot be represented safely', async () => {
  result.summary = { ...emptyCounts, totalChecks: '9007199254740993' };
  expect((await get().expect(500)).body.code).toBe('INTERNAL_SERVER_ERROR');
});
