import { randomUUID } from 'node:crypto';
import { env } from '../config/env.js';
import { logger } from '../config/logger.js';
import { monitorCheckFailures, monitorPolicy } from '../config/monitor.js';
import { listDueMonitorIds, reserveDueMonitor, verifyMonitorScheduleSchema } from '../repositories/monitor.repository.js';
import { checkMonitorTarget } from './health-check.service.js';
import { recordMonitorCheck } from './monitor-check.service.js';
import { monitorRetentionReady, runMonitorRetentionIfDue, startMonitorRetention, stopMonitorRetention } from './monitor-retention.service.js';
import {
  acquireMonitorExecution, availableMonitorSlots, executingMonitorIds, monitorExecutionSignal,
} from './monitor-execution.service.js';

let scheduler;

export function getSchedulerStatus() {
  if (!scheduler || scheduler.signal.aborted) return 'unavailable';
  const { lastPollAt, startedAt } = scheduler;
  // A stalled poll must not leave an old success visible indefinitely.
  if (performance.now() - (lastPollAt ?? startedAt) > 3 * monitorPolicy.scheduler.pollMs) return 'unavailable';
  if (lastPollAt === undefined) return 'unknown';
  return lastPollAt !== null && monitorRetentionReady() ? 'available' : 'unavailable';
}

async function executeScheduledCheck(monitorId, signal) {
  let failureEvent = 'scheduler_reservation_failed';
  try {
    const snapshot = await reserveDueMonitor(monitorId);
    if (!snapshot || signal.aborted) return;
    const attemptId = randomUUID();
    failureEvent = 'scheduled_check_failed';
    const result = await checkMonitorTarget(snapshot.targetUrl, { signal });
    if (signal.aborted || monitorCheckFailures.skipped.includes(result.failureCode)) return;

    failureEvent = 'scheduled_check_persistence_failed';
    const saved = await recordMonitorCheck(snapshot, result, 'SCHEDULED', attemptId, signal);
    if (saved.reason === 'INVALID_RESULT' || saved.reason === 'DUPLICATE_ATTEMPT') {
      logger.warn({ event: failureEvent, reason: saved.reason }, 'Scheduled observation was discarded');
    }
  } catch {
    logger.warn({ event: failureEvent }, 'Scheduled check did not complete');
  }
}

async function poll(state) {
  const { signal, checks } = state;
  const { candidateLimit } = monitorPolicy.scheduler;
  if (!state.schemaReady) {
    await verifyMonitorScheduleSchema();
    state.schemaReady = true;
  }
  if (signal.aborted) return;
  await runMonitorRetentionIfDue();
  if (signal.aborted) return;
  if (!monitorRetentionReady()) {
    state.lastPollAt = null;
    return;
  }
  if (availableMonitorSlots('SCHEDULED') <= 0) return;

  const due = await listDueMonitorIds(candidateLimit, executingMonitorIds());
  state.lastPollAt = performance.now();
  for (const id of due) {
    if (signal.aborted || availableMonitorSlots('SCHEDULED') <= 0) break;
    const execution = acquireMonitorExecution(id, 'SCHEDULED');
    if (!execution) continue;
    const work = executeScheduledCheck(id, AbortSignal.any([signal, execution.signal])).finally(() => {
      execution.release();
      checks.delete(work);
    });
    checks.add(work);
  }
}

function schedulePoll(state, delay) {
  state.timer = setTimeout(() => {
    if (state.signal.aborted) return;
    state.poll = poll(state).catch(() => {
      state.lastPollAt = null;
      logger.warn({ event: 'scheduler_poll_failed' }, 'Scheduled monitor polling failed');
    }).finally(() => {
      if (!state.signal.aborted) schedulePoll(state, monitorPolicy.scheduler.pollMs);
    });
  }, delay);
}

export function startMonitorScheduler() {
  if (scheduler || monitorExecutionSignal.aborted ||
      !env.MONITOR_EXECUTION_ENABLED || !env.MONITOR_SCHEDULER_ENABLED) return;
  const controller = new AbortController();
  scheduler = {
    controller,
    signal: AbortSignal.any([controller.signal, monitorExecutionSignal]),
    checks: new Set(),
    schemaReady: false,
    startedAt: performance.now(),
  };
  startMonitorRetention();
  logger.info({ event: 'scheduler_started' }, 'Monitor scheduler started');
  schedulePoll(scheduler, 0);
}

export async function stopMonitorScheduler() {
  const state = scheduler;
  if (!state) return;
  if (!state.stop) {
    state.controller.abort();
    clearTimeout(state.timer);
    state.stop = (async () => {
      await state.poll;
      await Promise.all(state.checks);
      await stopMonitorRetention();
      scheduler = undefined;
      logger.info({ event: 'scheduler_stopped' }, 'Monitor scheduler stopped');
    })();
  }
  await state.stop;
}
