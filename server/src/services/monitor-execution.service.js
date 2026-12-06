import { monitorPolicy } from '../config/monitor.js';

const shutdown = new AbortController();
const executing = new Map();
const count = { MANUAL: 0, SCHEDULED: 0 };

export const monitorExecutionSignal = shutdown.signal;

export function isMonitorExecuting(monitorId) {
  return executing.has(monitorId);
}

export function executingMonitorIds() {
  return [...executing.keys()];
}

export function availableMonitorSlots(source) {
  const policy = source === 'MANUAL' ? monitorPolicy.manualCheck : monitorPolicy.scheduler;
  return policy.maxConcurrent - count[source];
}

export function acquireMonitorExecution(monitorId, source) {
  if (shutdown.signal.aborted || executing.has(monitorId) || availableMonitorSlots(source) <= 0) return null;
  const done = Promise.withResolvers();
  executing.set(monitorId, done.promise);
  count[source] += 1;
  return () => {
    if (executing.get(monitorId) !== done.promise) return;
    executing.delete(monitorId);
    count[source] -= 1;
    done.resolve();
  };
}

export function stopMonitorExecutions() {
  shutdown.abort();
  return Promise.all(executing.values());
}
