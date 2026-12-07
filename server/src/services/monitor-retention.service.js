import { logger } from '../config/logger.js';
import { monitorPolicy } from '../config/monitor.js';
import { deleteExpiredMonitorChecks } from '../repositories/monitor-check.repository.js';

let retention;

export function monitorRetentionReady() {
  return !retention || (retention.ready && !retention.stopping);
}

export function runMonitorRetentionIfDue() {
  const state = retention;
  if (!state || state.stopping) return;
  if (state.work) return state.work;
  if (performance.now() < state.nextAt) return;
  const { retentionDays, retentionBatchSize, retentionMs } = monitorPolicy.scheduler;
  state.work = Promise.resolve().then(async () => {
    try {
      await deleteExpiredMonitorChecks(retentionDays, retentionBatchSize);
      state.ready = true;
    } catch {
      state.ready = false;
      logger.warn({ event: 'retention_cleanup_failed' }, 'Monitor checks paused until retention succeeds');
    } finally {
      state.nextAt = performance.now() + retentionMs;
      state.work = undefined;
    }
  });
  return state.work;
}

export function startMonitorRetention({ standalone = false } = {}) {
  if (retention) return;
  const state = { ready: false, nextAt: 0 };
  retention = state;
  if (!standalone) return;
  const tick = async () => {
    await runMonitorRetentionIfDue();
    if (!state.stopping) state.timer = setTimeout(tick, monitorPolicy.scheduler.retentionMs);
  };
  state.timer = setTimeout(tick, 0);
}

export async function stopMonitorRetention() {
  const state = retention;
  if (!state) return;
  state.stopping = true;
  clearTimeout(state.timer);
  await state.work;
  if (retention === state) retention = undefined;
}
