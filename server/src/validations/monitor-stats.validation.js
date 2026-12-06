import { z } from 'zod';
import { monitorStatsRanges } from '../config/monitor.js';
import { ApiError } from '../utils/ApiError.js';

const ranges = Object.keys(monitorStatsRanges);
const querySchema = z.strictObject({ range: z.enum(ranges).default('24h') });

export function validateMonitorStats(request, _response, next) {
  const result = querySchema.safeParse(request.query);
  if (!result.success) {
    const fields = new Set(result.error.issues.map(({ path: [field] }) => field === 'range' ? 'range' : 'query'));
    const details = [...fields].map((field) => ({
      field,
      message: field === 'range' ? 'Choose one range from ' + ranges.join(', ') : 'Unexpected query parameters are not allowed',
    }));
    throw new ApiError(400, 'Invalid monitor statistics query', 'VALIDATION_ERROR', details);
  }
  request.monitorStatsRange = result.data.range;
  next();
}
