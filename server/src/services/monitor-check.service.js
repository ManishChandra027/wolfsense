import { z } from 'zod';
import { monitorCheckFailures, monitorHttpFailureCode, monitorPolicy } from '../config/monitor.js';
import { withTransaction } from '../db/transaction.js';
import { insertMonitorCheck } from '../repositories/monitor-check.repository.js';
import { findOwnerMonitorCheckSnapshot } from '../repositories/monitor.repository.js';
import { ApiError } from '../utils/ApiError.js';

const sourceSchema = z.enum(['MANUAL', 'SCHEDULED']);
const uuidSchema = z.uuid();
const snapshotSchema = z.strictObject({
  id: uuidSchema,
  userId: uuidSchema,
  targetUrl: z.string().min(1).max(monitorPolicy.maxUrlLength),
  targetRevision: z.int32().positive(),
  isActive: z.boolean(),
});
const checkResultSchema = z.strictObject({
  outcome: z.enum(['UP', 'DOWN', 'UNKNOWN']),
  statusCode: z.int32().min(200).max(599).nullable(),
  responseTimeMs: z.int32().nonnegative().nullable(),
  durationMs: z.int32().nonnegative(),
  failureCode: z.string().max(64).nullable(),
  checkedAt: z.iso.datetime().refine((value) =>
    !value.startsWith('0000-') && /T\d{2}:\d{2}:\d{2}(\.\d{1,6})?Z$/.test(value)),
}).refine(({ outcome, statusCode, responseTimeMs, durationMs, failureCode }) => {
  if (statusCode !== null) {
    return responseTimeMs !== null && responseTimeMs <= durationMs &&
      outcome === (statusCode < 300 ? 'UP' : 'DOWN') && failureCode === monitorHttpFailureCode(statusCode);
  }
  if (responseTimeMs !== null) return false;
  if (outcome === 'DOWN') return monitorCheckFailures.target.includes(failureCode);
  return outcome === 'UNKNOWN' &&
    (monitorCheckFailures.unknown.includes(failureCode) || monitorCheckFailures.skipped.includes(failureCode));
});

function discarded(reason) {
  return { status: 'discarded', reason };
}

export async function recordMonitorCheck(snapshot, result, source, attemptId) {
  const expected = snapshotSchema.safeParse(snapshot);
  const observation = checkResultSchema.safeParse(result);
  if (!expected.success || !observation.success || !sourceSchema.safeParse(source).success ||
      !uuidSchema.safeParse(attemptId).success) return discarded('INVALID_RESULT');

  if (monitorCheckFailures.skipped.includes(observation.data.failureCode)) {
    return { status: 'skipped', reason: observation.data.failureCode };
  }

  const { id, userId, targetRevision, targetUrl } = expected.data;
  try {
    return await withTransaction(async (client) => {
      const current = await findOwnerMonitorCheckSnapshot(userId, id, client);
      if (!current) return discarded('MONITOR_NOT_FOUND');
      if (current.targetRevision !== targetRevision || current.targetUrl !== targetUrl) {
        return discarded('TARGET_CHANGED');
      }
      if (!current.isActive) return discarded('MONITOR_PAUSED');

      const check = await insertMonitorCheck(client, {
        id: attemptId, monitorId: id, targetRevision, source, result: observation.data,
      });
      return check ? { status: 'stored', check } : discarded('DUPLICATE_ATTEMPT');
    });
  } catch {
    throw new ApiError(500, 'The monitor check could not be stored.', 'MONITOR_CHECK_PERSISTENCE_FAILED');
  }
}
