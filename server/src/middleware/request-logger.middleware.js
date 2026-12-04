import { randomUUID } from 'node:crypto';
import pinoHttp from 'pino-http';
import { logger } from '../config/logger.js';

function isIncomplete(request, response) {
  return request.readableAborted || !response.writableFinished;
}

function completionFields(request, response, { responseTime }) {
  // Log the declared route pattern. Unmatched paths may contain user data.
  const route = request.route?.path;
  return {
    method: request.method,
    path: typeof route === 'string' ? (response.locals.routePrefix ?? '') + route : null,
    statusCode: response.headersSent ? response.statusCode : null,
    durationMs: responseTime,
    ...(response.locals.errorCode ? { code: response.locals.errorCode } : {}),
  };
}

function completionMessage(request, response) {
  if (isIncomplete(request, response)) return 'HTTP request incomplete';
  return response.statusCode >= 500 ? 'HTTP request failed' : 'HTTP request completed';
}

export const requestLogger = pinoHttp({
  logger,
  quietReqLogger: true,
  quietResLogger: true,
  wrapSerializers: false,
  serializers: { req: (request) => ({ method: request.method }) },
  customAttributeKeys: { reqId: 'requestId' },
  genReqId(_request, response) {
    const id = randomUUID();
    response.setHeader('X-Request-Id', id);
    return id;
  },
  customLogLevel(request, response, error) {
    if (error || response.statusCode >= 500 || response.locals.errorStatusCode >= 500) {
      return 'error';
    }

    if (response.statusCode >= 400 || isIncomplete(request, response)) return 'warn';
    return 'info';
  },
  customSuccessObject: completionFields,
  customErrorObject: (request, response, _error, fields) => completionFields(request, response, fields),
  customSuccessMessage: completionMessage,
  customErrorMessage: completionMessage,
});
