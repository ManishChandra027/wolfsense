import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { beforeEach, expect, it, vi } from 'vitest';
import app from '../src/app.js';
import { env } from '../src/config/env.js';
import { manualCheckLimits } from '../src/middleware/monitor-rate-limit.middleware.js';
import { findOwnerManualCheck } from '../src/repositories/monitor-check.repository.js';
import { findOwnerMonitorCheckSnapshot } from '../src/repositories/monitor.repository.js';
import { checkMonitorTarget } from '../src/services/health-check.service.js';
import { stopMonitorExecutions } from '../src/services/monitor-execution.service.js';
import { recordMonitorCheck } from '../src/services/monitor-check.service.js';
import { ApiError } from '../src/utils/ApiError.js';
import { signAccessToken } from '../src/utils/token.js';

const { sessions, logs } = vi.hoisted(() => ({ sessions: new Map(), logs: [] }));
vi.mock('../src/repositories/settings.repository.js', () => ({ readSettings: async () => ({ monitoringEnabled: true }) }));
vi.mock('../src/config/env.js', () => ({ env: {
  NODE_ENV: 'test', LOG_LEVEL: 'info', ACCESS_TOKEN_SECRET: '01'.repeat(32),
  AUTH_TRUSTED_ORIGINS: ['https://app.example.test'], MONITOR_EXECUTION_ENABLED: true,
} }));
vi.mock('../src/config/logger.js', async (original) => {
  const { createLogger } = await original();
  return { logger: createLogger('info', { write: (line) => logs.push(line) }) };
});
vi.mock('../src/repositories/auth-session.repository.js', async (original) => ({
  ...await original(), findActiveSession: (_id, userId) => sessions.get(userId),
}));
vi.mock('../src/repositories/monitor-check.repository.js', async (original) => ({
  ...await original(), findOwnerManualCheck: vi.fn(),
}));
vi.mock('../src/repositories/monitor.repository.js', async (original) => ({
  ...await original(), findOwnerMonitorCheckSnapshot: vi.fn(),
}));
vi.mock('../src/services/health-check.service.js', () => ({ checkMonitorTarget: vi.fn() }));
vi.mock('../src/services/monitor-check.service.js', () => ({ recordMonitorCheck: vi.fn() }));

let snapshot, attemptId;
const monitors = new Map();
const stored = new Map();
const target = 'https://fixture.example.com/health?private=value';
const up = { outcome: 'UP', statusCode: 200, responseTimeMs: 12, durationMs: 12,
  checkedAt: '2026-12-06T00:00:00.000Z', failureCode: null };
const noResponse = { ...up, outcome: 'UNKNOWN', statusCode: null, responseTimeMs: null };
const endpoint = (monitorId) => '/api/v1/monitors/' + monitorId + '/checks';
const cookie = (userId) => 'accessToken=' + signAccessToken(userId, randomUUID());

function addMonitor(userId = randomUUID(), verified = true) {
  sessions.set(userId, { id: userId, isEmailVerified: verified });
  const row = { id: randomUUID(), userId, targetUrl: target, targetRevision: 1, isActive: true };
  monitors.set(row.id, row);
  return row;
}

function post({ monitor = snapshot, userId = monitor.userId, id = attemptId, body = { attemptId: id }, csrf = true, auth = true } = {}) {
  const call = request(app).post(endpoint(monitor.id));
  if (csrf) call.set('X-CSRF-Protection', '1');
  if (auth) call.set('Cookie', cookie(userId));
  return call.send(body);
}

function get(id = attemptId, monitor = snapshot, userId = monitor.userId) {
  return request(app).get(endpoint(monitor.id) + '/' + id).set('Cookie', cookie(userId));
}

beforeEach(async () => {
  env.MONITOR_EXECUTION_ENABLED = true;
  monitors.clear();
  sessions.clear();
  stored.clear();
  logs.length = 0;
  snapshot = addMonitor();
  attemptId = randomUUID();
  await Promise.all([manualCheckLimits.process.resetKey('manual monitor check'), manualCheckLimits.ip.resetKey('127.0.0.1')]);
  vi.mocked(findOwnerMonitorCheckSnapshot).mockReset().mockImplementation(async (userId, id) => {
    const row = monitors.get(id);
    return row?.userId === userId ? { ...row } : undefined;
  });
  vi.mocked(findOwnerManualCheck).mockReset().mockImplementation(async (userId, id, attempt) => {
    const row = stored.get(attempt);
    const monitor = monitors.get(id);
    if (row?.monitorId !== id || monitor?.userId !== userId) return;
    const { targetRevision, ...check } = row;
    return { ...check, isHistorical: targetRevision !== monitor.targetRevision };
  });
  vi.mocked(checkMonitorTarget).mockReset().mockResolvedValue(up);
  vi.mocked(recordMonitorCheck).mockReset().mockImplementation(async (observed, result, source, id) => {
    if (stored.has(id)) return { status: 'discarded', reason: 'DUPLICATE_ATTEMPT' };
    const check = { ...result, id, source, monitorId: observed.id, targetRevision: observed.targetRevision };
    stored.set(id, check);
    return { status: 'stored', check };
  });
});

it('enforces authentication, CSRF, verification, ownership and strict input before execution', async () => {
  const unverified = addMonitor(undefined, false);
  await post({ auth: false }).expect(401);
  await post({ csrf: false }).expect(403);
  await post({ monitor: unverified }).expect(403);
  await post({ userId: addMonitor().userId }).expect(404);
  await post({ body: { attemptId, targetUrl: 'https://other.example.com' } }).expect(400);
  await post({ body: { attemptId, timeout: 30_000 } }).expect(400);
  await post({ body: { attemptId: 'invalid' } }).expect(400);
  await post({ monitor: { ...snapshot, id: 'invalid' } }).expect(400);
  await get('invalid').expect(400);
  expect(checkMonitorTarget).not.toHaveBeenCalled();
});

it('honors the execution gate and paused state', async () => {
  env.MONITOR_EXECUTION_ENABLED = false;
  const disabled = await post().expect(503);
  expect(disabled.body.code).toBe('MONITOR_EXECUTION_DISABLED');
  env.MONITOR_EXECUTION_ENABLED = true;
  snapshot.isActive = false;
  expect((await post().expect(409)).body.code).toBe('MONITOR_PAUSED');
  expect(checkMonitorTarget).not.toHaveBeenCalled();
});

it('limits manual requests independently and ignores forwarded peer headers', async () => {
  env.MONITOR_EXECUTION_ENABLED = false;
  for (let count = 0; count < 10; count += 1) {
    await post().set('X-Forwarded-For', '192.0.2.' + (count + 1)).expect(503);
  }
  const limited = await post().set('X-Forwarded-For', '192.0.2.99').expect(429);
  expect(limited.body.code).toBe('RATE_LIMITED');
  expect(Number(limited.headers['retry-after'])).toBeGreaterThan(0);
  const second = addMonitor();
  await post({ monitor: second }).expect(503);
  expect(checkMonitorTarget).not.toHaveBeenCalled();
});

it.each([
  up, { ...up, outcome: 'DOWN', statusCode: 500, failureCode: 'HTTP_STATUS_ERROR' },
  { ...noResponse, failureCode: 'DNS_UNAVAILABLE' },
])('persists $outcome and safely returns a confirmed observation', async (observation) => {
  vi.mocked(checkMonitorTarget).mockResolvedValue(observation);
  const response = await post().expect(201);
  const check = { ...observation, id: attemptId, monitorId: snapshot.id, source: 'MANUAL', isHistorical: false };
  expect(response.body.data.check).toEqual(check);
  expect(recordMonitorCheck).toHaveBeenCalledExactlyOnceWith(snapshot, observation, 'MANUAL', attemptId, expect.any(AbortSignal));
  expect(checkMonitorTarget).toHaveBeenCalledExactlyOnceWith(target, { signal: expect.any(AbortSignal) });
  expect(response.headers['cache-control']).toBe('no-store');
  expect(response.headers['x-request-id']).toBeTruthy();
  expect(logs.join('')).not.toMatch(/private=value|fixture\.example|targetRevision/);
});

it('returns stored attempts through both methods without another check and labels old revisions', async () => {
  await post().expect(201);
  snapshot.targetRevision += 1;
  env.MONITOR_EXECUTION_ENABLED = false;
  for (const response of [await post().expect(200), await get().expect(200)]) {
    expect(response.body.data.check).toMatchObject({ id: attemptId, isHistorical: true });
    expect(response.headers['cache-control']).toBe('no-store');
  }
  const other = addMonitor();
  const missing = await get(randomUUID()).expect(404);
  const foreign = await get(attemptId, snapshot, other.userId).expect(404);
  const mismatched = await get(attemptId, addMonitor(snapshot.userId)).expect(404);
  for (const response of [foreign, mismatched]) {
    expect(response.body.code).toBe('MONITOR_CHECK_NOT_FOUND');
    expect(response.body.message).toBe(missing.body.message);
  }
  expect(checkMonitorTarget).toHaveBeenCalledOnce();
});

it('returns cooldown with Retry-After and allows a new attempt after it expires', async () => {
  const time = vi.spyOn(performance, 'now').mockReturnValue(500);
  try {
    await post().expect(201);
    time.mockReturnValue(1_750);
    const response = await post({ id: randomUUID() }).expect(429);
    expect(response.body.code).toBe('MONITOR_CHECK_COOLDOWN');
    expect(response.headers['retry-after']).toBe('59');
    time.mockReturnValue(60_501);
    await post({ id: randomUUID() }).expect(201);
  } finally {
    time.mockRestore();
  }
});

it.each([
  ['ENGINE_BUSY', 'MONITOR_CHECK_BUSY'], ['CHECK_CANCELLED', 'MONITOR_CHECK_CANCELLED'],
])('does not persist or charge a cooldown for %s', async (failureCode, code) => {
  vi.mocked(checkMonitorTarget).mockResolvedValueOnce({ ...noResponse, failureCode });
  expect((await post().expect(503)).body.code).toBe(code);
  expect(recordMonitorCheck).not.toHaveBeenCalled();
  await post().expect(201);
});

it('enforces account, monitor and process limits through persistence', async () => {
  const pending = Promise.withResolvers();
  vi.mocked(recordMonitorCheck).mockReturnValue(pending.promise);
  const active = [snapshot, ...Array.from({ length: 4 }, () => addMonitor())];
  const sent = active.map((monitor) => post({ monitor, id: randomUUID() }).then((result) => result));
  try {
    await vi.waitFor(() => expect(recordMonitorCheck).toHaveBeenCalledTimes(5));
    expect((await post().expect(409)).body.code).toBe('MONITOR_CHECK_IN_PROGRESS');
    await post({ monitor: addMonitor(snapshot.userId) }).expect(409);
    expect((await post({ monitor: addMonitor() }).expect(503)).body.code).toBe('MONITOR_CHECK_BUSY');
    expect(checkMonitorTarget).toHaveBeenCalledTimes(5);
  } finally {
    pending.resolve({ status: 'discarded', reason: 'TARGET_CHANGED' });
    await Promise.allSettled(sent);
  }
  expect((await Promise.all(sent)).every((response) => response.status === 409)).toBe(true);
  vi.mocked(recordMonitorCheck).mockResolvedValue({ status: 'discarded', reason: 'MONITOR_PAUSED' });
  await post({ monitor: addMonitor() }).expect(409);
  expect(checkMonitorTarget).toHaveBeenCalledTimes(6);
});

it.each([
  ['TARGET_CHANGED', 409, 'MONITOR_TARGET_CHANGED'],
  ['MONITOR_PAUSED', 409, 'MONITOR_PAUSED'],
  ['MONITOR_NOT_FOUND', 404, 'MONITOR_NOT_FOUND'],
  ['DUPLICATE_ATTEMPT', 409, 'MONITOR_CHECK_CONFLICT'],
])('reports a persistence discard for %s', async (reason, status, code) => {
  vi.mocked(recordMonitorCheck).mockResolvedValue({ status: 'discarded', reason });
  const response = await post().expect(status);
  expect(response.body.code).toBe(code);
  expect(response.body.data).toBeUndefined();
});

it('reconciles the original UUID after an ambiguous database response without another check', async () => {
  vi.mocked(recordMonitorCheck).mockImplementationOnce(async (observed, result, source, id) => {
    stored.set(id, { ...result, id, source, monitorId: observed.id, targetRevision: observed.targetRevision });
    throw new ApiError(500, 'The monitor check could not be stored.', 'MONITOR_CHECK_PERSISTENCE_FAILED');
  });
  expect((await post().expect(500)).body.code).toBe('MONITOR_CHECK_PERSISTENCE_FAILED');
  expect((await get().expect(200)).body.data.check.id).toBe(attemptId);
  expect(checkMonitorTarget).toHaveBeenCalledOnce();
});

it('cancels on client disconnect and releases the monitor for another attempt', async () => {
  const started = Promise.withResolvers();
  const aborted = Promise.withResolvers();
  vi.mocked(checkMonitorTarget).mockImplementationOnce((_url, { signal }) => {
    started.resolve(signal);
    return new Promise((resolve) => signal.addEventListener('abort', () => {
      resolve({ ...noResponse, failureCode: 'CHECK_CANCELLED' });
      aborted.resolve();
    }, { once: true }));
  });
  const call = post();
  call.end(() => {});
  await started.promise;
  call.abort();
  await aborted.promise;
  expect(recordMonitorCheck).not.toHaveBeenCalled();
  await post().expect(201);
});

// Stop is latched for the process. Keep this last in this isolated test file.
it('stops new execution on shutdown and aborts outstanding network work', async () => {
  const started = Promise.withResolvers();
  vi.mocked(checkMonitorTarget).mockImplementationOnce((_url, { signal }) => {
    started.resolve(signal);
    return new Promise((resolve) => signal.addEventListener('abort',
      () => resolve({ ...noResponse, failureCode: 'CHECK_CANCELLED' }), { once: true }));
  });
  const response = post().then((result) => result);
  const signal = await started.promise;
  await stopMonitorExecutions();
  expect(signal.aborted).toBe(true);
  expect((await response).body.code).toBe('MONITOR_CHECK_CANCELLED');
  expect((await post({ monitor: addMonitor() }).expect(503)).body.code).toBe('MONITOR_EXECUTION_DISABLED');
  expect(recordMonitorCheck).not.toHaveBeenCalled();
});
