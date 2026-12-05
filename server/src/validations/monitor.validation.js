import { z } from 'zod';
import { monitorPolicy } from '../config/monitor.js';
import { validateBody } from '../middleware/validate-body.middleware.js';
import { ApiError } from '../utils/ApiError.js';
import { isMonitorUrlInput } from '../utils/monitorUrl.js';

const createMonitorSchema = z.strictObject({
  name: z.string().refine((value) => value.isWellFormed() && !/[\p{Cc}\p{Bidi_Control}]/u.test(value))
    .transform((value) => value.trim())
    .refine((value) => value.length > 0 && [...value].length <= monitorPolicy.maxNameLength),
  targetUrl: z.string().refine(isMonitorUrlInput).transform((value) => value.trim()),
  intervalSeconds: z.number().int()
    .refine((value) => monitorPolicy.intervalSeconds.includes(value))
    .default(monitorPolicy.defaultIntervalSeconds),
});

export const validateCreateMonitor = validateBody(createMonitorSchema, {
  name: `Provide a monitor name of 1 to ${monitorPolicy.maxNameLength} characters without control characters`,
  targetUrl: `Provide a target URL of at most ${monitorPolicy.maxUrlLength} characters without control characters`,
  intervalSeconds: `Choose an interval of ${monitorPolicy.intervalSeconds.join(', ')} seconds`,
});

const { defaultLimit, maxLimit } = monitorPolicy.pagination;
const listQuerySchema = z.strictObject({
  limit: z.string().regex(/^[1-9][0-9]?$/).transform(Number)
    .pipe(z.number().int().max(maxLimit)).default(defaultLimit),
  cursor: z.string().optional(),
  isActive: z.enum(['true', 'false']).transform((value) => value === 'true').optional(),
});
const listQueryMessages = {
  limit: `Provide an integer from 1 to ${maxLimit}`,
  cursor: 'Provide a single cursor',
  isActive: 'Provide true or false',
  query: 'Unexpected query parameters are not allowed',
};
const monitorIdSchema = z.uuid();

function invalidMonitorId() {
  return new ApiError(400, 'Invalid monitor ID', 'VALIDATION_ERROR', [
    { field: 'monitorId', message: 'Provide a valid UUID' },
  ]);
}

export function validateListMonitors(request, _response, next) {
  const result = listQuerySchema.safeParse(request.query);
  if (!result.success) {
    const fields = new Set(result.error.issues.map(({ path: [field] }) =>
      Object.hasOwn(listQueryMessages, field) ? field : 'query'));
    const details = [...fields].map((field) => ({ field, message: listQueryMessages[field] }));
    throw new ApiError(400, 'Invalid monitor query', 'VALIDATION_ERROR', details);
  }

  request.monitorList = result.data;
  next();
}

export function validateMonitorId(request, _response, next) {
  const result = monitorIdSchema.safeParse(request.params.monitorId);
  if (!result.success) throw invalidMonitorId();

  request.monitorId = result.data;
  next();
}

export function handleMonitorIdDecodingError(error, request, _response, next) {
  // Express decodes route parameters before calling the route handlers.
  if (!request.route && error instanceof URIError && error.status === 400) return next(invalidMonitorId());
  next(error);
}
