import { z } from 'zod';

export const incidentMonitorId = z.uuid().transform((value) => value.toLowerCase());
const timestamp = z.iso.datetime({ precision: 6 });
const incident = z.strictObject({
  id: z.uuid(),
  monitorId: z.uuid(),
  monitorName: z.string().min(1),
  targetRevision: z.int32().positive(),
  status: z.enum(['OPEN', 'RESOLVED', 'CANCELLED']),
  startedAt: timestamp,
  endedAt: timestamp.nullable(),
  endReason: z.enum(['RECOVERED', 'MONITOR_PAUSED', 'TARGET_CHANGED']).nullable(),
  isHistorical: z.boolean(),
}).refine(({ status, startedAt, endedAt, endReason }) => {
  if (status === 'OPEN') return endedAt === null && endReason === null;
  if (!endedAt || endedAt < startedAt) return false;
  return status === 'RESOLVED' ? endReason === 'RECOVERED' :
    endReason === 'MONITOR_PAUSED' || endReason === 'TARGET_CHANGED';
});

const page = z.strictObject({
  incidents: z.array(incident).max(50),
  pagination: z.strictObject({
    limit: z.int().min(1).max(50),
    hasMore: z.boolean(),
    nextCursor: z.string().min(1).max(288).regex(/^[A-Za-z0-9_-]+$/).nullable(),
  }),
});

export function incidentPageFor({ monitorId, status, limit, cursor }) {
  return page.refine(({ incidents, pagination }) =>
    pagination.limit === limit && incidents.length <= limit &&
    pagination.hasMore === (pagination.nextCursor !== null) &&
    (!pagination.hasMore || (incidents.length === limit && pagination.nextCursor !== cursor)) &&
    new Set(incidents.map(({ id }) => id)).size === incidents.length &&
    incidents.every((row, index) => {
      const previous = incidents[index - 1];
      return (!monitorId || row.monitorId === monitorId) && (!status || row.status === status) &&
        (!previous || previous.startedAt > row.startedAt ||
          (previous.startedAt === row.startedAt && previous.id > row.id));
    }));
}
