import { z } from 'zod';
import { runForMonitorAccount } from '../features/auth/sessionCoordinator.js';
import { api } from '../lib/axios.js';
import { normalizeApiError, PublicApiError } from '../lib/apiHandler.js';
import { monitorFailureLabels } from '../lib/monitorDisplay.js';
import { dashboardStatsFor } from '../validations/monitorStats.validation.js';

const monitorId = z.uuid();
const monitor = z.object({
  id: monitorId, name: z.string(), targetUrl: z.string(), intervalSeconds: z.number().int().positive(),
  isActive: z.boolean(), createdAt: z.iso.datetime(), updatedAt: z.iso.datetime(),
});
const detail = z.object({ monitor });
const page = z.object({
  monitors: z.array(monitor).max(20),
  pagination: z.object({
    limit: z.number().int().min(1).max(20), hasMore: z.boolean(), nextCursor: z.string().min(1).max(256).nullable(),
  }).refine(({ hasMore, nextCursor }) => hasMore === (nextCursor !== null)),
});
const success = z.object({ success: z.literal(true), message: z.string() });
const path = '/monitors';
const manualCheckUnavailable = new Set(['MONITOR_EXECUTION_DISABLED', 'MONITOR_CHECK_BUSY', 'MONITOR_CHECK_CANCELLED']);
const redirectStatuses = new Set([300, 301, 302, 303, 305, 307, 308]);
const unknownReasons = new Set(['DNS_UNAVAILABLE', 'INVALID_TARGET', 'TARGET_NOT_ALLOWED', 'INTERNAL_CHECK_ERROR']);
const checkResult = z.strictObject({
  id: monitorId, monitorId, source: z.literal('MANUAL'), outcome: z.enum(['UP', 'DOWN', 'UNKNOWN']),
  statusCode: z.int().min(200).max(599).nullable(),
  responseTimeMs: z.int32().nonnegative().nullable(), durationMs: z.int32().nonnegative(),
  failureCode: z.enum(Object.keys(monitorFailureLabels)).nullable(),
  checkedAt: z.iso.datetime(), isHistorical: z.boolean(),
}).refine(({ outcome, statusCode, responseTimeMs, durationMs, failureCode }) => {
  if (statusCode !== null) {
    if (responseTimeMs === null || responseTimeMs > durationMs) return false;
    if (statusCode < 300) return outcome === 'UP' && failureCode === null;
    return outcome === 'DOWN' && failureCode === (redirectStatuses.has(statusCode) ? 'REDIRECT_NOT_FOLLOWED' : 'HTTP_STATUS_ERROR');
  }
  if (responseTimeMs !== null || failureCode === null) return false;
  if (unknownReasons.has(failureCode)) return outcome === 'UNKNOWN';
  return outcome === 'DOWN' && failureCode !== 'REDIRECT_NOT_FOLLOWED' && failureCode !== 'HTTP_STATUS_ERROR';
});

function detailPath(id) {
  if (!monitorId.safeParse(id).success) {
    throw new PublicApiError({ ...normalizeApiError(), code: 'VALIDATION_ERROR', message: 'This monitor link is invalid.' });
  }
  return `${path}/${id}`;
}

async function request(userId, config, schema, signal, manualCheck = false) {
  const mutation = config.method !== 'get';
  return runForMonitorAccount(userId, async () => {
    try {
      const { data } = await api.request({ ...config, signal: mutation ? undefined : signal });
      const envelope = success.parse(data);
      return schema ? schema.parse(data.data) : envelope;
    } catch (error) {
      const failure = normalizeApiError(error);
      if (manualCheck && mutation) {
        const uncertain = failure.status === null || (failure.status >= 500 && !manualCheckUnavailable.has(failure.code));
        throw new PublicApiError(uncertain ? { ...failure, code: 'MONITOR_CHECK_OUTCOME_UNKNOWN',
          message: 'The check may have completed. Look up this attempt before starting another check.' } : failure);
      }
      const uncertain = mutation && (failure.status === null || (failure.status >= 500 && failure.code !== 'MONITOR_DNS_UNAVAILABLE'));
      throw new PublicApiError(uncertain ? { ...failure, code: 'MONITOR_OUTCOME_UNKNOWN',
        message: 'The change may have been saved. Refresh saved monitors before trying again.' } : failure);
    }
  }, signal);
}

export const listMonitors = (userId, params, signal) =>
  request(userId, { method: 'get', url: path, params }, page, signal);
export const getDashboardStats = (userId, range, signal) =>
  request(userId, { method: 'get', url: path + '/stats', params: { range } }, dashboardStatsFor(range), signal);
export const getMonitor = async (userId, id, signal) =>
  request(userId, { method: 'get', url: detailPath(id) }, detail, signal);
export const createMonitor = (userId, data, signal) => request(userId, { method: 'post', url: path, data }, detail, signal);
export const updateMonitor = async (userId, id, data, signal) => request(userId, { method: 'patch', url: detailPath(id), data }, detail, signal);
export const deleteMonitor = async (userId, id, signal) => request(userId, { method: 'delete', url: detailPath(id) }, undefined, signal);

function manualCheckResponse(id, attemptId) {
  if (!monitorId.safeParse(attemptId).success) {
    throw new PublicApiError({ ...normalizeApiError(), code: 'VALIDATION_ERROR', message: 'This check attempt ID is invalid.' });
  }
  return z.object({ check: checkResult.refine((check) => check.monitorId === id.toLowerCase() && check.id === attemptId.toLowerCase()) });
}

export const runMonitorCheck = async (userId, id, attemptId, signal) =>
  request(userId, { method: 'post', url: detailPath(id) + '/checks', data: { attemptId }, timeout: 30_000 },
    manualCheckResponse(id, attemptId), signal, true);

export const getMonitorCheck = async (userId, id, attemptId, signal) =>
  request(userId, { method: 'get', url: detailPath(id) + '/checks/' + encodeURIComponent(attemptId) },
    manualCheckResponse(id, attemptId), signal);
