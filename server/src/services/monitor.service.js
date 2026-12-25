import { env } from '../config/env.js';
import { withTransaction } from '../db/transaction.js';
import {
  countActiveForActivation, countOwnerMonitors, deleteOwnerMonitor, findOwnerMonitor, insertMonitor, listOwnerMonitors,
  findMonitorOwnerId, findOwnerMonitorCheckSnapshot, lockMonitorOwner, ownerMonitorExists, updateOwnerMonitor,
} from '../repositories/monitor.repository.js';
import { ApiError } from '../utils/ApiError.js';
import { decodeMonitorCursor, encodeMonitorCursor } from '../utils/monitorCursor.js';
import { validateMonitorTarget } from '../utils/monitorUrl.js';
import { cancelMonitorExecution } from './monitor-execution.service.js';
import { monitorUpdated } from './monitor-live.service.js';
import { cancelForMonitorUpdate } from './incident.service.js';

export function assertMonitoringAllowed(owner) {
  if (!owner) throw new ApiError(401, 'Session is invalid or expired.', 'SESSION_INVALID');
  if (owner.isSuspended) throw new ApiError(403, 'Monitoring is suspended for this account.', 'ACCOUNT_SUSPENDED');
}

async function requireActiveCapacity(client) {
  if (await countActiveForActivation(client) >= env.MAX_ACTIVE_MONITORS_GLOBAL) {
    throw new ApiError(409, 'The global active monitor limit has been reached. Try again when capacity is available.',
      'GLOBAL_MONITOR_LIMIT_REACHED');
  }
}

export async function createMonitor(userId, { name, targetUrl, intervalSeconds }) {
  const canonicalUrl = await validateMonitorTarget(targetUrl);

  const created = await withTransaction(async (client) => {
    const owner = await lockMonitorOwner(client, userId);
    assertMonitoringAllowed(owner);
    if (!owner.isEmailVerified) throw new ApiError(403, 'Verify your email to continue.', 'EMAIL_NOT_VERIFIED');

    // Read the count in a fresh READ COMMITTED snapshot after the owner lock is granted.
    if (await countOwnerMonitors(client, userId) >= env.MAX_MONITORS_PER_USER) {
      throw new ApiError(409, `An account can have at most ${env.MAX_MONITORS_PER_USER} monitors.`, 'MONITOR_LIMIT_REACHED');
    }
    await requireActiveCapacity(client);
    return insertMonitor(client, userId, { name, targetUrl: canonicalUrl, intervalSeconds });
  });
  monitorUpdated(userId, created.id);
  return created;
}

export async function listMonitors(userId, { limit, cursor, isActive }) {
  const before = cursor === undefined ? undefined : decodeMonitorCursor(cursor, isActive);
  const { rows, used } = await listOwnerMonitors(userId, { rowLimit: limit + 1, isActive, before });
  const hasMore = rows.length > limit;
  const page = rows.slice(0, limit);
  const nextCursor = hasMore ? encodeMonitorCursor(page.at(-1), isActive) : null;
  return {
    usage: { used, limit: env.MAX_MONITORS_PER_USER },
    monitors: page.map(({ cursorCreatedAt, ...monitor }) => monitor),
    pagination: { limit, hasMore, nextCursor },
  };
}

export async function getMonitor(userId, monitorId) {
  const monitor = await findOwnerMonitor(userId, monitorId);
  if (!monitor) throw monitorNotFound();
  return monitor;
}

function monitorNotFound() {
  return new ApiError(404, 'Monitor not found.', 'MONITOR_NOT_FOUND');
}

export async function updateMonitor(userId, monitorId, input) {
  const monitor = await applyUpdate(userId, monitorId, input);
  monitorUpdated(userId, monitorId);
  return monitor;
}

export async function manageMonitor(monitorId, action) {
  const userId = await findMonitorOwnerId(monitorId);
  if (!userId) throw monitorNotFound();
  if (action === 'delete') return deleteMonitor(userId, monitorId);
  const monitor = await applyUpdate(userId, monitorId, { isActive: action === 'resume' }, true);
  if (!monitor.isActive) cancelMonitorExecution(monitorId);
  monitorUpdated(userId, monitorId);
  return monitor;
}

async function applyUpdate(userId, monitorId, input, adminAction = false) {
  let changes = input;
  if (Object.hasOwn(input, 'targetUrl')) {
    if (!await ownerMonitorExists(userId, monitorId)) throw monitorNotFound();
    changes = { ...input, targetUrl: await validateMonitorTarget(input.targetUrl) };
  }
  return withTransaction(async (client) => {
    const owner = await lockMonitorOwner(client, userId);
    if (!adminAction || input.isActive) assertMonitoringAllowed(owner);
    const previous = await findOwnerMonitorCheckSnapshot(userId, monitorId, client, true);
    if (!previous) throw monitorNotFound();
    if (!adminAction && previous.pausedByAdmin && changes.isActive === true) {
      throw new ApiError(403, 'Only an administrator can resume this monitor.', 'MONITOR_ADMIN_PAUSED');
    }
    if (changes.isActive === true && !previous.isActive) await requireActiveCapacity(client);
    const monitor = await updateOwnerMonitor(userId, monitorId, changes, client, adminAction);
    if (!monitor) throw monitorNotFound();
    await cancelForMonitorUpdate(client, previous, monitor);
    return monitor;
  });
}

export async function deleteMonitor(userId, monitorId) {
  if (!await deleteOwnerMonitor(userId, monitorId)) throw monitorNotFound();
  cancelMonitorExecution(monitorId);
  monitorUpdated(userId, monitorId);
}
