import { ApiError } from '../utils/ApiError.js';

const invalidJson = new ApiError(400, 'Request body contains invalid JSON', 'INVALID_JSON');
const bodyTooLarge = new ApiError(413, 'Request body is too large', 'PAYLOAD_TOO_LARGE');
const invalidBody = new ApiError(400, 'Request body could not be read', 'INVALID_REQUEST_BODY');
const unsupportedBody = new ApiError(415, 'Request body encoding is unsupported', 'UNSUPPORTED_BODY_ENCODING');
const internalError = new ApiError(500, 'Internal server error', 'INTERNAL_SERVER_ERROR');

function toPublicError(error) {
  if (error instanceof ApiError) return error;

  switch (error?.type) {
    case 'entity.parse.failed': return invalidJson;
    case 'entity.too.large': return bodyTooLarge;
    case 'request.aborted':
    case 'request.size.invalid': return invalidBody;
    case 'encoding.unsupported':
    case 'charset.unsupported': return unsupportedBody;
    default: return internalError;
  }
}

export function errorMiddleware(error, request, response, next) {
  const { statusCode, message, code, details, retryAfter } = toPublicError(error);
  response.locals.errorCode = code;
  response.locals.errorStatusCode = statusCode;

  if (response.headersSent || response.destroyed) {
    return next(error);
  }

  if (statusCode === 429 && Number.isSafeInteger(retryAfter) && retryAfter > 0) {
    response.set('Retry-After', String(retryAfter));
  }

  response.status(statusCode).json({
    success: false,
    message,
    code,
    requestId: request.id,
    ...(details === undefined ? {} : { details }),
  });
}

export function handleErrorFallback(_error, request, response, next) {
  if (response.headersSent || response.destroyed) {
    // Let the request logger report the interrupted response.
    response.destroy();
    return;
  }

  // A failure while formatting an error still gets a safe response.
  return errorMiddleware(internalError, request, response, next);
}
