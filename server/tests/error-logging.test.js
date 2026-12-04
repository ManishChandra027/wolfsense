import { once } from 'node:events';
import { createServer, get } from 'node:http';
import express from 'express';
import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import app from '../src/app.js';
import { logger } from '../src/config/logger.js';
import { errorMiddleware, handleErrorFallback } from '../src/middleware/error.middleware.js';
import { requestLogger } from '../src/middleware/request-logger.middleware.js';
import { ApiError } from '../src/utils/ApiError.js';

const { lines } = vi.hoisted(() => ({ lines: [] }));

vi.mock('../src/config/env.js', () => ({
  env: { LOG_LEVEL: 'info', DATABASE_URL: 'postgresql://localhost/wolfsense_test' },
}));
vi.mock('../src/config/logger.js', async (importOriginal) => {
  const loggerModule = await importOriginal();
  return {
    ...loggerModule,
    logger: loggerModule.createLogger('info', { write: (line) => lines.push(line) }),
  };
});

const testApp = express();
const details = [{ field: 'name', message: 'Name is required' }];
const secretError = 'SELECT password FROM users; postgresql://admin:internal-secret@private-host/db';

testApp.use(requestLogger);
testApp.get('/known', () => {
  throw new ApiError(422, 'Invalid input', 'VALIDATION_ERROR', details);
});
testApp.get('/sync', () => {
  throw Object.assign(new Error(secretError), { statusCode: 400 });
});
testApp.get('/async', async () => {
  throw new Error(secretError);
});
testApp.get('/invalid-details', () => {
  throw new ApiError(400, 'Invalid input', 'VALIDATION_ERROR', { value: 1n });
});
testApp.get('/tokens/:token', (_request, response) => {
  response.setHeader('Set-Cookie', 'session=response-secret');
  response.sendStatus(204);
});
testApp.get('/interrupted', (_request, response, next) => {
  response.write('partial');
  setImmediate(() => next(new Error(secretError)));
});
testApp.get('/waiting', () => {});
testApp.use(errorMiddleware, handleErrorFallback);

const requestIdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

beforeEach(() => { lines.length = 0; });

function expectCompletion(response, fields) {
  const requestId = response.headers['x-request-id'];
  expect(requestId).toMatch(requestIdPattern);
  const records = lines.map((line) => JSON.parse(line)).filter((entry) => entry.requestId === requestId);
  expect(records).toEqual([expect.objectContaining({
    name: 'WolfSense',
    statusCode: response.status,
    durationMs: expect.any(Number),
    ...fields,
  })]);
  expect(records[0].durationMs).toBeGreaterThanOrEqual(0);
}

describe('centralized errors', () => {
  it('constructs an ApiError with a stack and deliberate public fields', () => {
    const error = new ApiError(422, 'Invalid input', 'VALIDATION_ERROR', details);
    expect(error).toBeInstanceOf(Error);
    expect(error).toMatchObject({
      name: 'ApiError', statusCode: 422, message: 'Invalid input', code: 'VALIDATION_ERROR', details,
    });
    expect(error.stack).toContain('ApiError: Invalid input');
  });

  it('returns a trusted error with safe details and a correlated request ID', async () => {
    const response = await request(testApp).get('/known').expect(422);
    expect(response.body).toEqual({
      success: false,
      message: 'Invalid input',
      code: 'VALIDATION_ERROR',
      requestId: response.headers['x-request-id'],
      details,
    });
    expectCompletion(response, { method: 'GET', path: '/known', level: 40, code: 'VALIDATION_ERROR' });
  });

  it.each(['/sync', '/async', '/invalid-details'])('returns and logs a safe 500 for %s', async (path) => {
    const response = await request(testApp).get(path).expect(500);
    expect(response.body).toEqual({
      success: false,
      message: 'Internal server error',
      code: 'INTERNAL_SERVER_ERROR',
      requestId: response.headers['x-request-id'],
    });
    expectCompletion(response, { method: 'GET', path, level: 50, code: 'INTERNAL_SERVER_ERROR' });
    expect(response.text + lines.join('')).not.toMatch(/SELECT password|internal-secret|private-host|"stack"|"err"/);
  });

  it.each([
    ['malformed', '{"password":"body-secret"', 400, 'INVALID_JSON'],
    ['oversized', JSON.stringify({ password: 'body-secret'.repeat(11_000) }), 413, 'PAYLOAD_TOO_LARGE'],
  ])('returns a safe error for a %s JSON body', async (_kind, body, status, code) => {
    const response = await request(app).post('/api/v1/health')
      .set('Content-Type', 'application/json').send(body).expect(status);
    expect(response.body).toMatchObject({ success: false, code, requestId: response.headers['x-request-id'] });
    expectCompletion(response, { method: 'POST', path: null, level: 40, code });
    expect(response.text + lines.join('')).not.toMatch(/body-secret|"stack"/);
  });
});

describe('request logging', () => {
  it('issues distinct IDs and logs only safe HTTP metadata', async () => {
    const health = await request(app).get('/api/v1/health?key=query-secret')
      .set('Authorization', 'Bearer authorization-secret')
      .set('Cookie', 'session=cookie-secret')
      .set('X-Request-Id', 'client-id')
      .expect(200);
    const unknown = await request(app).get('/unmatched-path-secret').expect(404);
    const token = await request(testApp).get('/tokens/path-secret').expect(204);

    const ids = [health, unknown, token].map((response) => response.headers['x-request-id']);
    expect(new Set(ids).size).toBe(3);
    expect(ids).not.toContain('client-id');
    expect(unknown.body).toEqual({
      success: false, message: 'Route not found', code: 'ROUTE_NOT_FOUND', requestId: ids[1],
    });
    expectCompletion(health, { method: 'GET', path: '/api/v1/health', level: 30 });
    expectCompletion(unknown, { method: 'GET', path: null, level: 40, code: 'ROUTE_NOT_FOUND' });
    expectCompletion(token, { method: 'GET', path: '/tokens/:token', level: 30 });
    expect(lines.join('')).not.toMatch(/query-secret|authorization-secret|cookie-secret|client-id|path-secret|response-secret|"headers"/);
  });

  it('logs an interrupted response once without leaking its error', async () => {
    await expect(request(testApp).get('/interrupted')).rejects.toThrow(/aborted|socket hang up/);
    await vi.waitFor(() => expect(lines).toHaveLength(1));
    expect(JSON.parse(lines[0])).toMatchObject({
      method: 'GET',
      path: '/interrupted',
      statusCode: 200,
      requestId: expect.stringMatching(requestIdPattern),
      code: 'INTERNAL_SERVER_ERROR',
      level: 50,
      msg: 'HTTP request incomplete',
    });
    expect(lines.join('')).not.toMatch(/internal-secret|private-host/);
  });

  it('logs a client disconnect before headers with no HTTP status', async () => {
    const server = createServer(testApp).listen(0, '127.0.0.1');

    try {
      await once(server, 'listening');
      const handled = once(server, 'request');
      const client = get(`http://127.0.0.1:${server.address().port}/waiting`);
      client.on('error', () => {});
      await handled;
      client.destroy();
      await vi.waitFor(() => expect(lines).toHaveLength(1));
      expect(JSON.parse(lines[0])).toMatchObject({
        method: 'GET', path: '/waiting', statusCode: null, level: 40, msg: 'HTTP request incomplete',
      });
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  });

  it('redacts sensitive fields that reach the shared logger', () => {
    logger.info({
      password: 'secret-password',
      passwordHash: 'secret-hash',
      refreshTokenHash: 'secret-refresh-hash',
      ACCESS_TOKEN_SECRET: 'secret-signing-key',
      authentication: { accessToken: 'secret-access', refreshToken: 'secret-refresh', apiKey: 'secret-key' },
      DATABASE_URL: 'postgresql://secret-connection',
      req: { headers: { authorization: 'secret-authorization', cookie: 'secret-cookie' } },
      res: { headers: { 'set-cookie': 'secret-set-cookie' } },
    }, 'Redaction test');
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain('[Redacted]');
    expect(lines[0]).not.toContain('secret-');
  });
});
