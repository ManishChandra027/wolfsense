import { withTransaction } from '../db/transaction.js';
import { lockActiveMonitors, lockMonitorOwner, updateOwnerMonitor } from '../repositories/monitor.repository.js';
import { setSuspension } from '../repositories/user.repository.js';
import { ApiError } from '../utils/ApiError.js';
import { cancelForMonitorUpdate } from './incident.service.js';
import { cancelMonitorExecution } from './monitor-execution.service.js';
import { monitorUpdated } from './monitor-live.service.js';

export async function changeSuspension(userId, isSuspended) {
  const paused = await withTransaction(async (client) => {
    const owner = await lockMonitorOwner(client, userId);
    if (!owner) throw new ApiError(404, 'User not found.', 'USER_NOT_FOUND');
    if (owner.role !== 'USER') throw new ApiError(403, 'Administrator accounts are protected.', 'ADMIN_PROTECTED');
    if (owner.isSuspended === isSuspended) return null;

    await setSuspension(client, userId, isSuspended);
    if (!isSuspended) return [];

    const active = await lockActiveMonitors(client, userId);
    for (const previous of active) {
      const monitor = await updateOwnerMonitor(userId, previous.id, { isActive: false }, client);
      await cancelForMonitorUpdate(client, previous, monitor);
    }
    return active;
  });

  if (paused) {
    for (const { id } of paused) cancelMonitorExecution(id);
    monitorUpdated(userId, null);
  }
  return { id: userId, isSuspended };
}
