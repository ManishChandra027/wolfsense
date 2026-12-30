import { readSettings } from '../repositories/settings.repository.js';
import { z } from 'zod';
import { monitorCheckFailures, monitorHttpFailureCode, monitorPolicy } from '../config/monitor.js';
import { withTransaction } from '../db/transaction.js';
import { insertMonitorCheck, readOwnerMonitorHistory } from '../repositories/monitor-check.repository.js';
import { findOwnerMonitorCheckSnapshot } from '../repositories/monitor.repository.js';
import { ApiError } from '../utils/ApiError.js';
import { encodeHistoryCursor } from '../utils/monitorHistoryCursor.js';
import { monitorRetentionReady } from './monitor-retention.service.js';
import { monitorUpdated } from './monitor-live.service.js';
import { notifyIncident } from './incident-email.service.js';
import { evaluateIncident } from './incident.service.js';

export async function listMonitorChecks(userId, monitorId, options) {
  const { range, limit, revision, cursor } = options;
  const rows = await readOwnerMonitorHistory(userId, monitorId, options);
  if (!rows.length) throw new ApiError(404, 'Monitor not found.', 'MONITOR_NOT_FOUND');
  const [{ targetRevision, from, to }] = rows;
  if (cursor && revision === 'current' && cursor.targetRevision !== targetRevision) {
    throw new ApiError(409, 'The target changed. Return to the first page of check history.', 'STALE_HISTORY_CURSOR');
  }
  const checks = rows.slice(0, limit).map(({ check }) => check).filter(Boolean);
  const hasMore = rows.length > limit;
  const nextCursor = hasMore ? encodeHistoryCursor(monitorId, checks.at(-1), options, targetRevision) : null;
  return { checks, pagination: { limit, hasMore, nextCursor }, targetRevision, range, from, to };
}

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

export async function recordMonitorCheck(snapshot, result, source, attemptId, signal) {
  const expected = snapshotSchema.safeParse(snapshot);
  const observation = checkResultSchema.safeParse(result);
  if (!expected.success || !observation.success || !sourceSchema.safeParse(source).success ||
      !uuidSchema.safeParse(attemptId).success) return discarded('INVALID_RESULT');

  if (monitorCheckFailures.skipped.includes(observation.data.failureCode)) {
    return { status: 'skipped', reason: observation.data.failureCode };
  }

  const { id, userId, targetRevision, targetUrl } = expected.data;
  let transition;
  let emailEnabled;
  let resultAfterCommit;
  try {
    resultAfterCommit = await withTransaction(async (client) => {
      const current = await findOwnerMonitorCheckSnapshot(userId, id, client);
      if (!current) return discarded('MONITOR_NOT_FOUND');
      if (current.targetRevision !== targetRevision || current.targetUrl !== targetUrl) {
        return discarded('TARGET_CHANGED');
      }
      if (signal?.aborted || !current.isActive) return discarded('MONITOR_PAUSED');
      if (!monitorRetentionReady()) return discarded('RETENTION_UNAVAILABLE');

      // Serialize the final eligibility decision with global changes through commit.
      const settings = await readSettings(client);
      if (!settings.monitoringEnabled || signal?.aborted) return discarded('MONITORING_DISABLED');
      emailEnabled = settings.incidentEmailsEnabled;
      const check = await insertMonitorCheck(client, {
        id: attemptId, monitorId: id, targetRevision, source, result: observation.data,
      });
      if (!check) return discarded('DUPLICATE_ATTEMPT');
      if (source === 'SCHEDULED') transition = await evaluateIncident(client, check);
      return { status: 'stored', check };
    });
  } catch {
    throw new ApiError(500, 'The monitor check could not be stored.', 'MONITOR_CHECK_PERSISTENCE_FAILED');
  }
  if (resultAfterCommit.status === 'stored') monitorUpdated(userId, id);
  if (transition && emailEnabled) notifyIncident(transition, resultAfterCommit.check);
  return resultAfterCommit;
}
