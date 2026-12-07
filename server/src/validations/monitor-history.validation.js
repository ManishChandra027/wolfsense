import { z } from 'zod';
import { monitorPolicy } from '../config/monitor.js';
import { ApiError } from '../utils/ApiError.js';
import { decodeHistoryCursor, historyFilters } from '../utils/monitorHistoryCursor.js';

const { defaultLimit, maxLimit } = monitorPolicy.historyPagination;
const historyQuery = z.strictObject({
  range: historyFilters.range.default('24h'),
  outcome: historyFilters.outcome.optional(),
  source: historyFilters.source.optional(),
  revision: historyFilters.revision.default('current'),
  limit: z.string().regex(/^[1-9][0-9]?$/).transform(Number).pipe(z.int().max(maxLimit)).default(defaultLimit),
  cursor: z.string().optional(),
});

export function validateMonitorHistory(request, _response, next) {
  const result = historyQuery.safeParse(request.query);
  if (!result.success) throw new ApiError(400, 'Invalid check history query.', 'VALIDATION_ERROR');
  const { cursor, ...filters } = result.data;
  request.monitorHistory = { ...filters, cursor: cursor === undefined ? null : decodeHistoryCursor(cursor, request.monitorId, filters) };
  next();
}
