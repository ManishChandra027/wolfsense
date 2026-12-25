import { monitorPolicy } from '../config/monitor.js';

const shutdown = new AbortController();
const executing = new Map();
const count = { MANUAL: 0, SCHEDULED: 0 };

export const monitorExecutionSignal = shutdown.signal;

export function isMonitorExecuting(monitorId) {
  return executing.has(monitorId);
}

export function cancelMonitorExecution(monitorId) {
  executing.get(monitorId)?.controller.abort();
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
  const controller = new AbortController();
  executing.set(monitorId, { controller, promise: done.promise });
  count[source] += 1;
  const release = () => {
    if (executing.get(monitorId)?.controller !== controller) return;
    executing.delete(monitorId);
    count[source] -= 1;
    done.resolve();
  };
  return { release, signal: controller.signal };
}

export function stopMonitorExecutions() {
  shutdown.abort();
  return Promise.all([...executing.values()].map(({ promise }) => promise));
}
