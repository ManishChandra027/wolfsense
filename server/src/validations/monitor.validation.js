import { z } from 'zod';
import { monitorPolicy } from '../config/monitor.js';
import { validateBody } from '../middleware/validate-body.middleware.js';
import { ApiError } from '../utils/ApiError.js';
import { isMonitorUrlInput } from '../utils/monitorUrl.js';

const monitorFields = {
  name: z.string().refine((value) => value.isWellFormed() && !/[\p{Cc}\p{Bidi_Control}]/u.test(value))
    .transform((value) => value.trim())
    .refine((value) => value.length > 0 && [...value].length <= monitorPolicy.maxNameLength),
  targetUrl: z.string().refine(isMonitorUrlInput).transform((value) => value.trim()),
  intervalSeconds: z.number().int()
    .refine((value) => monitorPolicy.intervalSeconds.includes(value)),
};

const monitorMessages = {
  name: `Provide a monitor name of 1 to ${monitorPolicy.maxNameLength} characters without control characters`,
  targetUrl: `Provide a target URL of at most ${monitorPolicy.maxUrlLength} characters without control characters`,
  intervalSeconds: `Choose an interval of ${monitorPolicy.intervalSeconds.join(', ')} seconds`,
  isActive: 'Provide a boolean for the enabled state',
  body: 'Provide at least one monitor field to update',
};
const createMonitorSchema = z.strictObject({
  ...monitorFields,
  intervalSeconds: monitorFields.intervalSeconds.default(monitorPolicy.defaultIntervalSeconds),
});
const updateMonitorSchema = z.strictObject({ ...monitorFields, isActive: z.boolean() }).partial()
  .refine((value) => Object.keys(value).length > 0, { path: ['body'] });

export const validateCreateMonitor = validateBody(createMonitorSchema, monitorMessages);
export const validateUpdateMonitor = validateBody(updateMonitorSchema, monitorMessages);
const validateEmptyDeleteBody = validateBody(z.strictObject({}).optional(), {});

export function validateDeleteMonitor(request, response, next) {
  const hasBody = Number(request.get('Content-Length')) > 0 || request.get('Transfer-Encoding') !== undefined;
  // The global JSON parser leaves bodies with other content types unparsed.
  if (request.body === undefined && hasBody) {
    throw new ApiError(400, 'Invalid request body', 'VALIDATION_ERROR', [
      { field: 'body', message: 'Send no body or an empty JSON object' },
    ]);
  }
  return validateEmptyDeleteBody(request, response, next);
}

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
const monitorIdSchema = z.uuid().transform((value) => value.toLowerCase());
export const validateManualCheck = validateBody(z.strictObject({ attemptId: monitorIdSchema }), {
  attemptId: 'Provide a valid attempt UUID',
});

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

export function validateCheckAttemptId(request, _response, next) {
  const result = monitorIdSchema.safeParse(request.params.attemptId);
  if (!result.success) throw new ApiError(400, 'Invalid check attempt ID', 'VALIDATION_ERROR', [
    { field: 'attemptId', message: 'Provide a valid UUID' },
  ]);
  request.attemptId = result.data;
  next();
}

export function handleMonitorIdDecodingError(error, request, _response, next) {
  // Express decodes route parameters before calling the route handlers.
  if (!request.route && error instanceof URIError && error.status === 400) return next(invalidMonitorId());
  next(error);
}
