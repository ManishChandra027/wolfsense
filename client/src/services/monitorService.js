import { z } from 'zod';
import { runForMonitorAccount } from '../features/auth/sessionCoordinator.js';
import { api } from '../lib/axios.js';
import { normalizeApiError, PublicApiError } from '../lib/apiHandler.js';
import { dashboardStatsFor, monitorStatsFor, storedCheckFields } from '../validations/monitorStats.validation.js';
import { monitorHistoryFor } from '../validations/monitorHistory.validation.js';

const monitorId = z.uuid();
const monitor = z.object({
  id: monitorId, name: z.string(), targetUrl: z.string(), intervalSeconds: z.number().int().positive(),
  isActive: z.boolean(), pausedByAdmin: z.boolean().default(false), createdAt: z.iso.datetime(), updatedAt: z.iso.datetime(),
});
const detail = z.object({ monitor });
const detailSnapshot = z.object({ monitor: monitor.extend({ targetRevision: z.int32().positive() }) });
const page = z.object({
  usage: z.object({ used: z.int().nonnegative(), limit: z.int().positive() }),
  monitors: z.array(monitor).max(20),
  pagination: z.object({
    limit: z.number().int().min(1).max(20), hasMore: z.boolean(), nextCursor: z.string().min(1).max(256).nullable(),
  }).refine(({ hasMore, nextCursor }) => hasMore === (nextCursor !== null)),
});
const success = z.object({ success: z.literal(true), message: z.string() });
const path = '/monitors';
const manualCheckUnavailable = new Set(['MONITOR_EXECUTION_DISABLED', 'MONITOR_CHECK_BUSY', 'MONITOR_CHECK_CANCELLED', 'MONITOR_RETENTION_UNAVAILABLE']);
const checkResult = z.strictObject({
  ...storedCheckFields, source: z.literal('MANUAL'),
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
      const { data, headers } = await api.request(mutation ? config : {
        ...config, signal, headers: { 'X-WolfSense-Account': userId },
      });
      // Fail closed if a proxy or an older server omitted the account check.
      if (!mutation && headers.get('X-WolfSense-Account') !== userId) {
        throw new PublicApiError({ ...normalizeApiError(), code: 'SESSION_UNCONFIRMED',
          message: 'Could not confirm the account for this request. Try again.' });
      }
      const envelope = success.parse(data);
      return schema ? schema.parse(data.data) : envelope;
    } catch (error) {
      const failure = normalizeApiError(error);
      if (!mutation && error instanceof z.ZodError) {
        throw new PublicApiError({ ...failure, code: 'INVALID_MONITOR_RESPONSE',
          message: 'WolfSense received invalid monitoring data. Try refreshing.' });
      }
      if (manualCheck && mutation) {
        const uncertain = failure.status === null || (failure.status >= 500 && !manualCheckUnavailable.has(failure.code));
        throw new PublicApiError(uncertain ? { ...failure, code: 'MONITOR_CHECK_OUTCOME_UNKNOWN',
          message: 'The check may have completed. Look up this attempt before starting another check.' } : failure);
      }
      const uncertain = mutation && (failure.status === null || (failure.status >= 500 && failure.code !== 'MONITOR_DNS_UNAVAILABLE'));
      throw new PublicApiError(uncertain ? { ...failure, code: 'MONITOR_OUTCOME_UNKNOWN',
        message: 'The change may have been saved. Refresh saved monitors before trying again.' } : failure);
    }
  }, signal, !mutation);
}

export const readMonitoringData = (userId, url, params, schema, signal) =>
  request(userId, { method: 'get', url, params }, schema, signal);

export const listMonitors = (userId, params, signal) =>
  request(userId, { method: 'get', url: path, params }, page, signal);
export const getDashboardStats = (userId, range, signal) =>
  request(userId, { method: 'get', url: path + '/stats', params: { range } }, dashboardStatsFor(range), signal);
export const getMonitor = async (userId, id, signal) =>
  request(userId, { method: 'get', url: detailPath(id) },
    detailSnapshot.refine(({ monitor }) => monitor.id === id.toLowerCase()), signal);
export const getMonitorStats = async (userId, id, range, signal) =>
  request(userId, { method: 'get', url: detailPath(id) + '/stats', params: { range } }, monitorStatsFor(id, range), signal);
export const listMonitorChecks = async (userId, id, params = {}, signal) =>
  request(userId, { method: 'get', url: detailPath(id) + '/checks', params }, monitorHistoryFor(id, params), signal);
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
