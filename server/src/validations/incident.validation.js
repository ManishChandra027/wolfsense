import { z } from 'zod';
import { monitorPolicy } from '../config/monitor.js';
import { ApiError } from '../utils/ApiError.js';
import { decodeIncidentCursor, incidentStatus } from '../utils/incidentCursor.js';

const { defaultLimit, maxLimit } = monitorPolicy.historyPagination;
const incidentQuery = z.strictObject({
  status: incidentStatus.optional(),
  monitorId: z.uuid().transform((value) => value.toLowerCase()).optional(),
  limit: z.string().regex(/^[1-9][0-9]?$/).transform(Number).pipe(z.int().max(maxLimit)).default(defaultLimit),
  cursor: z.string().optional(),
});

export function validateIncidentList(request, _response, next) {
  const result = incidentQuery.safeParse(request.query);
  if (!result.success) throw new ApiError(400, 'Invalid incident query.', 'VALIDATION_ERROR');
  const { cursor, ...filters } = result.data;
  request.incidentList = { ...filters, cursor: cursor === undefined ? null : decodeIncidentCursor(cursor, filters) };
  next();
}
