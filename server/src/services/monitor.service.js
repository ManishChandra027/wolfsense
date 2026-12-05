import { monitorPolicy } from '../config/monitor.js';
import { withTransaction } from '../db/transaction.js';
import { countOwnerMonitors, insertMonitor, lockMonitorOwner } from '../repositories/monitor.repository.js';
import { ApiError } from '../utils/ApiError.js';
import { validateMonitorTarget } from '../utils/monitorUrl.js';

export async function createMonitor(userId, { name, targetUrl, intervalSeconds }) {
  const canonicalUrl = await validateMonitorTarget(targetUrl);

  return withTransaction(async (client) => {
    const owner = await lockMonitorOwner(client, userId);
    if (!owner) throw new ApiError(401, 'Session is invalid or expired.', 'SESSION_INVALID');
    if (!owner.isEmailVerified) throw new ApiError(403, 'Verify your email to continue.', 'EMAIL_NOT_VERIFIED');

    // Read the count in a fresh READ COMMITTED snapshot after the owner lock is granted.
    if (await countOwnerMonitors(client, userId) >= monitorPolicy.accountQuota) {
      throw new ApiError(409, `An account can have at most ${monitorPolicy.accountQuota} monitors.`, 'MONITOR_LIMIT_REACHED');
    }
    return insertMonitor(client, userId, { name, targetUrl: canonicalUrl, intervalSeconds });
  });
}
