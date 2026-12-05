import { isAxiosError } from 'axios';

const fallbackMessage = 'WolfSense could not complete the request. Try again.';
const errorCode = /^[A-Z][A-Z0-9_]{0,63}$/;
const requestIdPattern = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;
const fieldName = /^[A-Za-z][A-Za-z0-9]{0,39}$/;
const httpDate = /^[A-Za-z]{3}, \d{2} [A-Za-z]{3} \d{4} \d{2}:\d{2}:\d{2} GMT$/;

function publicText(value) {
  if (typeof value !== 'string' || value.length > 300 || /\p{Cc}/u.test(value)) return null;
  return value.trim() || null;
}

function readRequestId(value) {
  return typeof value === 'string' && requestIdPattern.test(value) ? value : null;
}

function readHeader(headers, name) {
  return typeof headers?.get === 'function' ? headers.get(name) : headers?.[name];
}

function readRetryAfter(value) {
  if (typeof value !== 'string' && typeof value !== 'number') return null;
  const header = String(value).trim();
  if (/^\d+$/.test(header)) {
    const seconds = Number(header);
    return Number.isSafeInteger(seconds) ? seconds : null;
  }
  if (!httpDate.test(header)) return null;
  const timestamp = Date.parse(header);
  return Number.isFinite(timestamp) ? Math.max(0, Math.ceil((timestamp - Date.now()) / 1_000)) : null;
}

function readValidationDetails(details) {
  if (!Array.isArray(details)) return [];
  return details.slice(0, 20).flatMap((detail) => {
    const message = publicText(detail?.message);
    const field = detail?.field;
    return typeof field === 'string' && fieldName.test(field) && message ? [{ field, message }] : [];
  });
}

export function normalizeApiError(error) {
  if (error instanceof PublicApiError) return error.publicError;
  const result = {
    kind: 'unexpected',
    message: fallbackMessage,
    status: null,
    code: null,
    requestId: null,
    details: [],
    retryAfterSeconds: null,
  };
  if (!isAxiosError(error)) return result;

  if (!error.response) {
    if (error.code === 'ECONNABORTED' || error.code === 'ETIMEDOUT') {
      return { ...result, kind: 'timeout', message: 'The request timed out. Try again.' };
    }
    if (error.code === 'ERR_CANCELED') {
      return { ...result, kind: 'cancelled', message: 'The request was cancelled.' };
    }
    if (error.code === 'ERR_NETWORK' || error.request) {
      return { ...result, kind: 'network', message: 'Unable to reach WolfSense. Check your connection and try again.' };
    }
    return result;
  }

  const { status, data, headers } = error.response;
  result.kind = 'http';
  if (Number.isInteger(status) && status >= 100 && status <= 599) result.status = status;
  result.requestId = readRequestId(readHeader(headers, 'x-request-id'));
  result.retryAfterSeconds = readRetryAfter(readHeader(headers, 'retry-after'));

  // Only the backend's public error envelope can supply user-facing text.
  if (data?.success !== false || typeof data.code !== 'string' || !errorCode.test(data.code)) return result;
  result.code = data.code;
  result.message = publicText(data.message) ?? fallbackMessage;
  result.requestId ??= readRequestId(data.requestId);
  if (result.code === 'VALIDATION_ERROR') result.details = readValidationDetails(data.details);
  return result;
}

export class PublicApiError extends Error {
  constructor(publicError) {
    super(publicError.message);
    this.publicError = publicError;
  }
}
