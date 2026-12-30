import { readSettings } from '../repositories/settings.repository.js';
import { env } from '../config/env.js';
import { monitorPolicy } from '../config/monitor.js';
import { findOwnerManualCheck } from '../repositories/monitor-check.repository.js';
import { findOwnerMonitorCheckSnapshot } from '../repositories/monitor.repository.js';
import { ApiError } from '../utils/ApiError.js';
import { checkMonitorTarget } from './health-check.service.js';
import { recordMonitorCheck } from './monitor-check.service.js';
import { monitorRetentionReady } from './monitor-retention.service.js';
import { acquireMonitorExecution, isMonitorExecuting, monitorExecutionSignal } from './monitor-execution.service.js';

const activeAccounts = new Set();
const activeAttempts = new Set();
const cooldowns = new Map();

const disabled = () => new ApiError(403, 'Monitoring services are temporarily disabled.', 'MONITORING_DISABLED');
const unavailable = () => new ApiError(503, 'Manual monitor checks are unavailable.', 'MONITOR_EXECUTION_DISABLED');
const maintenance = () => new ApiError(503, 'Monitoring history maintenance is temporarily unavailable.', 'MONITOR_RETENTION_UNAVAILABLE');
const busy = () => new ApiError(503, 'Manual check capacity is busy. Try again shortly.', 'MONITOR_CHECK_BUSY');
const cancelled = () => new ApiError(503, 'The manual check was cancelled.', 'MONITOR_CHECK_CANCELLED');
const notFound = () => new ApiError(404, 'Monitor not found.', 'MONITOR_NOT_FOUND');
const paused = () => new ApiError(409, 'Resume this monitor before checking it.', 'MONITOR_PAUSED');
const conflict = () => new ApiError(409, 'This check attempt conflicts with another attempt.', 'MONITOR_CHECK_CONFLICT');

export async function getManualCheck(userId, monitorId, attemptId) {
  const check = await findOwnerManualCheck(userId, monitorId, attemptId);
  if (!check) throw new ApiError(404, 'Monitor check not found.', 'MONITOR_CHECK_NOT_FOUND');
  return check;
}

export async function runManualCheck(userId, monitorId, attemptId, clientSignal) {
  let signal = clientSignal ? AbortSignal.any([monitorExecutionSignal, clientSignal]) : monitorExecutionSignal;
  if (!(await readSettings()).monitoringEnabled) throw disabled();
  const initial = await findOwnerMonitorCheckSnapshot(userId, monitorId);
  if (!initial) throw notFound();
  const existing = await findOwnerManualCheck(userId, monitorId, attemptId);
  if (existing) return { check: existing, created: false };
  if (!env.MONITOR_EXECUTION_ENABLED || monitorExecutionSignal.aborted) throw unavailable();
  if (!monitorRetentionReady()) throw maintenance();
  if (signal.aborted) throw cancelled();
  if (!initial.isActive) throw paused();

  if (isMonitorExecuting(monitorId) || activeAccounts.has(userId)) {
    throw new ApiError(409, 'A monitor check is already running.', 'MONITOR_CHECK_IN_PROGRESS');
  }
  if (activeAttempts.has(attemptId)) throw conflict();
  const { cooldownMs, maxCooldownEntries } = monitorPolicy.manualCheck;
  const now = performance.now();
  for (const [id, deadline] of cooldowns) {
    if (deadline <= now) cooldowns.delete(id);
  }
  const deadline = cooldowns.get(monitorId);
  if (deadline !== undefined) {
    const error = new ApiError(429, 'Wait before checking this monitor again.', 'MONITOR_CHECK_COOLDOWN');
    error.retryAfter = Math.ceil((deadline - now) / 1000);
    throw error;
  }
  if (cooldowns.size + activeAccounts.size >= maxCooldownEntries) throw busy();

  const execution = acquireMonitorExecution(monitorId, 'MANUAL');
  if (!execution) throw busy();
  signal = AbortSignal.any([signal, execution.signal]);
  activeAccounts.add(userId);
  activeAttempts.add(attemptId);
  let completed = false;
  try {
    const snapshot = await findOwnerMonitorCheckSnapshot(userId, monitorId);
    if (!snapshot) throw notFound();
    const matching = await findOwnerManualCheck(userId, monitorId, attemptId);
    if (matching) return { check: matching, created: false };
    if (signal.aborted) throw cancelled();
    if (!snapshot.isActive) throw paused();

    if (!(await readSettings()).monitoringEnabled) throw disabled();
    if (signal.aborted) throw cancelled();
    const result = await checkMonitorTarget(snapshot.targetUrl, { signal });
    if (signal.aborted || result.failureCode === 'CHECK_CANCELLED') throw cancelled();
    if (result.failureCode === 'ENGINE_BUSY') throw busy();
    if (!monitorRetentionReady()) throw maintenance();
    completed = true;

    const saved = await recordMonitorCheck(snapshot, result, 'MANUAL', attemptId, signal);
    if (saved.status === 'stored') {
      const { targetRevision, ...check } = saved.check;
      return { check: { ...check, isHistorical: false }, created: true };
    }
    if (saved.reason === 'MONITORING_DISABLED') throw disabled();
    if (saved.reason === 'MONITOR_NOT_FOUND') throw notFound();
    if (saved.reason === 'MONITOR_PAUSED') throw paused();
    if (saved.reason === 'RETENTION_UNAVAILABLE') throw maintenance();
    if (saved.reason === 'TARGET_CHANGED') {
      throw new ApiError(409, 'The monitor target changed during the check.', 'MONITOR_TARGET_CHANGED');
    }
    if (saved.reason === 'DUPLICATE_ATTEMPT') {
      const matching = await findOwnerManualCheck(userId, monitorId, attemptId);
      if (matching) return { check: matching, created: false };
      throw conflict();
    }
    throw new ApiError(500, 'The monitor check could not be stored.', 'MONITOR_CHECK_PERSISTENCE_FAILED');
  } finally {
    if (completed) cooldowns.set(monitorId, performance.now() + cooldownMs);
    activeAccounts.delete(userId);
    activeAttempts.delete(attemptId);
    execution.release();
  }
}
