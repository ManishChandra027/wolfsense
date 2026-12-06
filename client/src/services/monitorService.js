import { z } from 'zod';
import { runForMonitorAccount } from '../features/auth/sessionCoordinator.js';
import { api } from '../lib/axios.js';
import { normalizeApiError, PublicApiError } from '../lib/apiHandler.js';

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

function detailPath(id) {
  if (!monitorId.safeParse(id).success) {
    throw new PublicApiError({ ...normalizeApiError(), code: 'VALIDATION_ERROR', message: 'This monitor link is invalid.' });
  }
  return `${path}/${id}`;
}

async function request(userId, config, schema, signal) {
  const mutation = config.method !== 'get';
  return runForMonitorAccount(userId, async () => {
    try {
      const { data } = await api.request({ ...config, signal: mutation ? undefined : signal });
      const envelope = success.parse(data);
      return schema ? schema.parse(data.data) : envelope;
    } catch (error) {
      const failure = normalizeApiError(error);
      const uncertain = mutation && (failure.status === null || (failure.status >= 500 && failure.code !== 'MONITOR_DNS_UNAVAILABLE'));
      throw new PublicApiError(uncertain ? { ...failure, code: 'MONITOR_OUTCOME_UNKNOWN',
        message: 'The change may have been saved. Refresh saved monitors before trying again.' } : failure);
    }
  }, signal);
}

export const listMonitors = (userId, params, signal) =>
  request(userId, { method: 'get', url: path, params }, page, signal);
export const getMonitor = async (userId, id, signal) =>
  request(userId, { method: 'get', url: detailPath(id) }, detail, signal);
export const createMonitor = (userId, data, signal) => request(userId, { method: 'post', url: path, data }, detail, signal);
export const updateMonitor = async (userId, id, data, signal) => request(userId, { method: 'patch', url: detailPath(id), data }, detail, signal);
export const deleteMonitor = async (userId, id, signal) => request(userId, { method: 'delete', url: detailPath(id) }, undefined, signal);
