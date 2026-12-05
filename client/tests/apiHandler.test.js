import { AxiosError, AxiosHeaders } from 'axios';
import { expect, it, vi } from 'vitest';
import { normalizeApiError } from '../src/lib/apiHandler.js';

const requestId = 'a5ec5cc0-11d2-4d71-b05f-70cedc77d159';

function httpError(status, data, headers = {}) {
  return new AxiosError('raw private error', 'ERR_BAD_REQUEST', { data: 'private request body' },
    { cookie: 'private cookie' }, { status, data, headers: new AxiosHeaders(headers) });
}

it('keeps only public backend error fields and valid validation details', () => {
  const error = httpError(400, {
    success: false, code: 'VALIDATION_ERROR', message: 'Invalid request body', requestId,
    details: [
      { field: 'email', message: 'Provide a valid email', submittedValue: 'private value' },
      { field: 'password', message: 'bad\u0000message' },
      { field: 'private.field', message: 'Private field' },
      { password: 'private value' },
    ],
    internal: 'private error detail',
  });
  expect(normalizeApiError(error)).toEqual({
    kind: 'http', status: 400, code: 'VALIDATION_ERROR', message: 'Invalid request body',
    requestId, details: [{ field: 'email', message: 'Provide a valid email' }], retryAfterSeconds: null,
  });
});

it('reads a Retry-After duration and request ID from headers', () => {
  const error = httpError(429, { success: false, code: 'RATE_LIMITED', message: 'Try again later.' },
    { 'Retry-After': '60', 'X-Request-Id': requestId });
  expect(normalizeApiError(error)).toMatchObject({
    kind: 'http', status: 429, code: 'RATE_LIMITED', requestId, retryAfterSeconds: 60,
  });
});

it('converts a Retry-After HTTP date to remaining seconds', () => {
  const now = new Date('2026-12-05T13:00:00Z');
  const clock = vi.spyOn(Date, 'now').mockReturnValue(now.getTime());
  try {
    const retry = new Date(now.getTime() + 5_000).toUTCString();
    expect(normalizeApiError(httpError(429, {}, { 'Retry-After': retry })).retryAfterSeconds).toBe(5);
  } finally {
    clock.mockRestore();
  }
});

it.each([['ERR_NETWORK', 'network'], ['ECONNABORTED', 'timeout'], ['ETIMEDOUT', 'timeout'], ['ERR_CANCELED', 'cancelled']])(
  'normalizes %s without exposing request internals', (code, kind) => {
    const error = new AxiosError('private exception', code, { data: 'private password' });
    const normalized = normalizeApiError(error);
    expect(normalized).toMatchObject({ kind, status: null, code: null, requestId: null });
    expect(JSON.stringify(normalized)).not.toContain('private');
  },
);

it('handles a proxy failure or non-API exception without exposing its raw message or body', () => {
  const response = normalizeApiError(httpError(500, '<html>private stack trace</html>', { 'X-Request-Id': 'private-value' }));
  expect(response).toEqual({
    kind: 'http', status: 500, code: null, message: 'WolfSense could not complete the request. Try again.',
    requestId: null, details: [], retryAfterSeconds: null,
  });
  expect(normalizeApiError(new Error('private path'))).toMatchObject({ kind: 'unexpected', message: response.message });
});
