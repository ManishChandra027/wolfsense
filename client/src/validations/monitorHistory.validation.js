import { z } from 'zod';
import { dashboardRanges, isStoredCheck, storedCheckFields } from './monitorStats.validation.js';

const exactUtc = z.iso.datetime({ precision: 6 });
const historyPage = z.strictObject({
  targetRevision: z.int32().positive(),
  checks: z.array(z.strictObject({ ...storedCheckFields, checkedAt: exactUtc, source: z.enum(['MANUAL', 'SCHEDULED']) })
    .refine(isStoredCheck)).max(50),
  pagination: z.strictObject({
    limit: z.int().min(1).max(50),
    hasMore: z.boolean(),
    nextCursor: z.string().min(1).max(448).regex(/^[A-Za-z0-9_-]+$/).nullable(),
  }),
  range: z.enum(Object.keys(dashboardRanges)),
  from: exactUtc,
  to: exactUtc,
});

export function monitorHistoryFor(monitorId, { range = '24h', limit = 20, revision = 'current', outcome, source }) {
  return historyPage.refine((data) => {
    const { checks, pagination, from, to } = data;
    return data.range === range && from < to && pagination.limit === limit && checks.length <= limit &&
      pagination.hasMore === (pagination.nextCursor !== null) && (!pagination.hasMore || checks.length === limit) &&
      new Set(checks.map(({ id }) => id)).size === checks.length &&
      checks.every((check, index) => {
        const previous = checks[index - 1];
        return check.monitorId === monitorId.toLowerCase() && (revision === 'all' || !check.isHistorical) &&
          (!outcome || check.outcome === outcome) && (!source || check.source === source) &&
          check.checkedAt >= from && check.checkedAt < to &&
          (!previous || previous.checkedAt > check.checkedAt || (previous.checkedAt === check.checkedAt && previous.id > check.id));
      });
  });
}
