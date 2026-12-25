import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { env } from '../src/config/env.js';
import { logger } from '../src/config/logger.js';
import { monitorPolicy } from '../src/config/monitor.js';
import { deleteExpiredMonitorChecks } from '../src/repositories/monitor-check.repository.js';
import {
  findOwnerMonitorCheckSnapshot, listDueMonitorIds, reserveDueMonitor, verifyMonitorScheduleSchema,
} from '../src/repositories/monitor.repository.js';
import { checkMonitorTarget } from '../src/services/health-check.service.js';
import { runManualCheck } from '../src/services/manual-check.service.js';
import { executingMonitorIds } from '../src/services/monitor-execution.service.js';
import { getSchedulerStatus, startMonitorScheduler, stopMonitorScheduler } from '../src/services/monitor-scheduler.service.js';
import { monitorRetentionReady, startMonitorRetention, stopMonitorRetention } from '../src/services/monitor-retention.service.js';
import { recordMonitorCheck } from '../src/services/monitor-check.service.js';

vi.mock('../src/repositories/settings.repository.js', () => ({ readSettings: async () => ({ monitoringEnabled: true }) }));
vi.mock('../src/config/env.js', () => ({ env: {} }));
vi.mock('../src/config/logger.js', () => ({ logger: { info: vi.fn(), warn: vi.fn() } }));
vi.mock('../src/repositories/monitor.repository.js', () => ({
  findOwnerMonitorCheckSnapshot: vi.fn(), listDueMonitorIds: vi.fn(), reserveDueMonitor: vi.fn(),
  verifyMonitorScheduleSchema: vi.fn(),
}));
vi.mock('../src/repositories/monitor-check.repository.js', () => ({
  deleteExpiredMonitorChecks: vi.fn(), findOwnerManualCheck: vi.fn(),
}));
vi.mock('../src/services/health-check.service.js', () => ({ checkMonitorTarget: vi.fn() }));
vi.mock('../src/services/monitor-check.service.js', () => ({ recordMonitorCheck: vi.fn() }));

const policy = monitorPolicy.scheduler;
const up = { outcome: 'UP', statusCode: 200, responseTimeMs: 5, durationMs: 5,
  failureCode: null, checkedAt: '2026-12-06T00:00:00.000Z' };
const snapshot = () => ({
  id: randomUUID(), userId: randomUUID(), targetUrl: 'https://example.com/?private=value', targetRevision: 1, isActive: true,
});
let item;
let pending;

function deferred() {
  const work = Promise.withResolvers();
  pending.push(work);
  return work;
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
  vi.resetAllMocks();
  env.MONITOR_EXECUTION_ENABLED = true;
  env.MONITOR_SCHEDULER_ENABLED = true;
  pending = [];
  item = snapshot();
  vi.mocked(listDueMonitorIds).mockResolvedValue([]);
  vi.mocked(reserveDueMonitor).mockImplementation(async (id) => ({ ...item, id }));
  vi.mocked(findOwnerMonitorCheckSnapshot).mockImplementation(async () => item);
  vi.mocked(checkMonitorTarget).mockResolvedValue(up);
  vi.mocked(recordMonitorCheck).mockImplementation(async (monitor, result, source, attemptId) => ({
    status: 'stored', check: { ...result, id: attemptId, monitorId: monitor.id, targetRevision: monitor.targetRevision, source },
  }));
});

afterEach(async () => {
  const stop = stopMonitorScheduler();
  for (const work of pending) work.resolve();
  await stop;
  await stopMonitorRetention();
  vi.useRealTimers();
});

it('reports runtime readiness, failure, recovery, stalled polling and shutdown', async () => {
  expect(getSchedulerStatus()).toBe('unavailable');
  startMonitorScheduler();
  expect(getSchedulerStatus()).toBe('unknown');
  await vi.advanceTimersByTimeAsync(0);
  expect(getSchedulerStatus()).toBe('available');
  vi.mocked(listDueMonitorIds).mockRejectedValueOnce(new Error('offline'));
  await vi.advanceTimersByTimeAsync(policy.pollMs);
  expect(getSchedulerStatus()).toBe('unavailable');
  await vi.advanceTimersByTimeAsync(policy.pollMs);
  expect(getSchedulerStatus()).toBe('available');
  const work = deferred();
  vi.mocked(listDueMonitorIds).mockReturnValueOnce(work.promise);
  await vi.advanceTimersByTimeAsync(policy.pollMs * 4);
  expect(getSchedulerStatus()).toBe('unavailable');
  work.resolve([]);
  await stopMonitorScheduler();
  expect(getSchedulerStatus()).toBe('unavailable');
});

it('runs one bounded retention timer in manual-only mode and gates new observations until recovery', async () => {
  env.MONITOR_SCHEDULER_ENABLED = false;
  const cleanup = deferred();
  vi.mocked(deleteExpiredMonitorChecks).mockReturnValueOnce(cleanup.promise).mockRejectedValueOnce(new Error('private'))
    .mockResolvedValueOnce(0);
  startMonitorRetention({ standalone: true });
  startMonitorRetention({ standalone: true });
  await vi.advanceTimersByTimeAsync(policy.retentionMs);
  expect(deleteExpiredMonitorChecks).toHaveBeenCalledExactlyOnceWith(30, 1_000);
  expect(monitorRetentionReady()).toBe(false);
  await expect(runManualCheck(item.userId, item.id, randomUUID())).rejects.toMatchObject({ code: 'MONITOR_RETENTION_UNAVAILABLE' });
  cleanup.resolve(0);
  await vi.advanceTimersByTimeAsync(0);
  expect(monitorRetentionReady()).toBe(true);
  await vi.advanceTimersByTimeAsync(policy.retentionMs);
  expect(monitorRetentionReady()).toBe(false);
  expect(checkMonitorTarget).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(policy.retentionMs);
  expect(monitorRetentionReady()).toBe(true);
});

it.each([[false, false], [true, false], [false, true]])('keeps the scheduler off with flags %s and %s', async (execution, scheduler) => {
  expect(vi.getTimerCount()).toBe(0);
  env.MONITOR_EXECUTION_ENABLED = execution;
  env.MONITOR_SCHEDULER_ENABLED = scheduler;
  startMonitorScheduler();
  await vi.advanceTimersByTimeAsync(policy.pollMs * 2);
  expect(vi.getTimerCount()).toBe(0);
  expect(verifyMonitorScheduleSchema).not.toHaveBeenCalled();
  expect(checkMonitorTarget).not.toHaveBeenCalled();
});

it('checks the schema and retention before dispatching up to five in a bounded batch', async () => {
  const candidates = Array.from({ length: policy.candidateLimit }, () => randomUUID());
  const first = deferred();
  const checks = deferred();
  vi.mocked(deleteExpiredMonitorChecks).mockReturnValue(first.promise);
  vi.mocked(listDueMonitorIds).mockResolvedValue(candidates);
  vi.mocked(checkMonitorTarget).mockReturnValue(checks.promise);
  startMonitorScheduler();
  startMonitorScheduler();
  await vi.advanceTimersByTimeAsync(policy.pollMs * 4);
  expect(verifyMonitorScheduleSchema).toHaveBeenCalledOnce();
  expect(deleteExpiredMonitorChecks).toHaveBeenCalledExactlyOnceWith(30, 1_000);
  expect(listDueMonitorIds).not.toHaveBeenCalled();
  first.resolve(0);
  await vi.advanceTimersByTimeAsync(0);
  expect(listDueMonitorIds).toHaveBeenCalledExactlyOnceWith(20, []);
  expect(reserveDueMonitor.mock.calls.flat()).toEqual(candidates.slice(0, 5));
  expect(checkMonitorTarget).toHaveBeenCalledTimes(5);
  await vi.advanceTimersByTimeAsync(policy.pollMs);
  expect(listDueMonitorIds).toHaveBeenCalledOnce();
  checks.resolve(up);
  await vi.advanceTimersByTimeAsync(0);
  expect(recordMonitorCheck).toHaveBeenCalledTimes(5);
  expect(recordMonitorCheck.mock.calls[0]).toEqual([{ ...item, id: candidates[0] }, up, 'SCHEDULED', expect.any(String), expect.any(AbortSignal)]);
  expect(new Set(recordMonitorCheck.mock.calls.map((call) => call[3])).size).toBe(5);
  expect(executingMonitorIds()).toEqual([]);
});

it('retries unavailable schema and gates dispatch after retention failures', async () => {
  vi.mocked(verifyMonitorScheduleSchema).mockRejectedValueOnce(new Error('private schema detail'));
  vi.mocked(deleteExpiredMonitorChecks).mockRejectedValueOnce(new Error('private database detail'));
  vi.mocked(listDueMonitorIds).mockResolvedValueOnce([item.id]);
  startMonitorScheduler();
  await vi.advanceTimersByTimeAsync(1);
  expect(deleteExpiredMonitorChecks).not.toHaveBeenCalled();
  expect(getSchedulerStatus()).toBe('unavailable');
  await vi.advanceTimersByTimeAsync(policy.pollMs * 3);
  expect(deleteExpiredMonitorChecks).toHaveBeenCalledOnce();
  expect(getSchedulerStatus()).toBe('unavailable');
  expect(checkMonitorTarget).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(policy.retentionMs);
  expect(deleteExpiredMonitorChecks).toHaveBeenCalledTimes(2);
  expect(checkMonitorTarget).toHaveBeenCalledOnce();
  expect(getSchedulerStatus()).toBe('available');
  const warnings = JSON.stringify(logger.warn.mock.calls);
  expect(warnings).toContain('retention_cleanup_failed');
  expect(warnings).toContain('scheduler_poll_failed');
  expect(warnings).not.toContain('private');
});

it('excludes a manual check and preserves its cooldown after scheduled work', async () => {
  const manual = deferred();
  const enteredEngine = deferred();
  const scheduled = snapshot();
  vi.mocked(checkMonitorTarget).mockImplementationOnce(() => {
    enteredEngine.resolve();
    return manual.promise;
  });
  vi.mocked(listDueMonitorIds).mockResolvedValueOnce([item.id, scheduled.id]).mockResolvedValueOnce([item.id]);
  const run = runManualCheck(item.userId, item.id, randomUUID());
  await enteredEngine.promise;
  startMonitorScheduler();
  await vi.advanceTimersByTimeAsync(1);
  expect(listDueMonitorIds).toHaveBeenCalledExactlyOnceWith(20, [item.id]);
  expect(reserveDueMonitor).toHaveBeenCalledExactlyOnceWith(scheduled.id);
  manual.resolve(up);
  await run;
  await vi.advanceTimersByTimeAsync(policy.pollMs);
  expect(reserveDueMonitor).toHaveBeenLastCalledWith(item.id);
  await expect(runManualCheck(item.userId, item.id, randomUUID())).rejects.toMatchObject({
    code: 'MONITOR_CHECK_COOLDOWN',
  });
});

it('blocks manual execution through scheduled persistence and drains pending writes at stop', async () => {
  const saved = deferred();
  vi.mocked(listDueMonitorIds).mockResolvedValueOnce([item.id]);
  vi.mocked(recordMonitorCheck).mockReturnValueOnce(saved.promise);
  startMonitorScheduler();
  await vi.advanceTimersByTimeAsync(1);
  await expect(runManualCheck(item.userId, item.id, randomUUID())).rejects.toMatchObject({
    code: 'MONITOR_CHECK_IN_PROGRESS',
  });
  const stopped = vi.fn();
  const stop = stopMonitorScheduler().then(stopped);
  await vi.advanceTimersByTimeAsync(policy.pollMs * 2);
  expect(stopped).not.toHaveBeenCalled();
  expect(listDueMonitorIds).toHaveBeenCalledOnce();
  saved.resolve({ status: 'stored' });
  await stop;
  expect(executingMonitorIds()).toEqual([]);
  expect(vi.getTimerCount()).toBe(0);
});

it.each(['ENGINE_BUSY', 'CHECK_CANCELLED'])('skips persistence and releases guards for %s', async (failureCode) => {
  vi.mocked(listDueMonitorIds).mockResolvedValueOnce([item.id]);
  vi.mocked(checkMonitorTarget).mockResolvedValue({ ...up, failureCode });
  startMonitorScheduler();
  await vi.advanceTimersByTimeAsync(1);
  expect(recordMonitorCheck).not.toHaveBeenCalled();
  expect(executingMonitorIds()).toEqual([]);
});

it('contains reservation errors, persistence failures and stale results without replay', async () => {
  const ids = [item.id, randomUUID(), randomUUID()];
  vi.mocked(listDueMonitorIds).mockResolvedValueOnce(ids);
  vi.mocked(reserveDueMonitor).mockRejectedValueOnce(new Error('private target'));
  vi.mocked(recordMonitorCheck).mockRejectedValueOnce(new Error('private credentials'))
    .mockResolvedValueOnce({ status: 'discarded', reason: 'TARGET_CHANGED' });
  startMonitorScheduler();
  await vi.advanceTimersByTimeAsync(policy.pollMs * 4);
  expect(reserveDueMonitor).toHaveBeenCalledTimes(3);
  expect(checkMonitorTarget).toHaveBeenCalledTimes(2);
  expect(recordMonitorCheck).toHaveBeenCalledTimes(2);
  expect(executingMonitorIds()).toEqual([]);
  const warnings = JSON.stringify(logger.warn.mock.calls);
  expect(warnings).toContain('scheduler_reservation_failed');
  expect(warnings).toContain('scheduled_check_persistence_failed');
  expect(warnings).not.toContain('private');
});

it('aborts network work and prevents later dispatch when a polling query is already underway', async () => {
  const lateCandidates = deferred();
  const cancelled = vi.fn();
  vi.mocked(listDueMonitorIds).mockResolvedValueOnce([item.id]).mockReturnValueOnce(lateCandidates.promise);
  vi.mocked(checkMonitorTarget).mockImplementation((_url, { signal }) => new Promise((resolve) => {
    signal.addEventListener('abort', () => {
      cancelled();
      resolve({ ...up, failureCode: 'CHECK_CANCELLED' });
    }, { once: true });
  }));
  startMonitorScheduler();
  await vi.advanceTimersByTimeAsync(policy.pollMs + 1);
  expect(listDueMonitorIds).toHaveBeenCalledTimes(2);
  const stopped = stopMonitorScheduler();
  expect(cancelled).toHaveBeenCalledOnce();
  lateCandidates.resolve([randomUUID()]);
  await stopped;
  expect(reserveDueMonitor).toHaveBeenCalledOnce();
  expect(recordMonitorCheck).not.toHaveBeenCalled();
  expect(vi.getTimerCount()).toBe(0);
});
