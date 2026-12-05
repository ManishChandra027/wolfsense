import request from 'supertest';
import { expect, it, vi } from 'vitest';
import app from '../src/app.js';

const { registerUser, logs } = vi.hoisted(() => ({
  registerUser: vi.fn(async ({ email, fullName }) => ({ email, fullName, isEmailVerified: false })),
  logs: [],
}));

vi.mock('../src/config/env.js', () => ({ env: { LOG_LEVEL: 'info' } }));
vi.mock('../src/config/logger.js', async (importOriginal) => {
  const { createLogger } = await importOriginal();
  return { logger: createLogger('info', { write: (line) => logs.push(line) }) };
});
vi.mock('../src/services/auth.service.js', () => ({ registerUser }));

const endpoint = '/api/v1/auth/register';
const post = (path = endpoint) => request(app).post(path).set('X-CSRF-Protection', '1');
const fullName = 'Example User';
const password = 'sample passphrase for limiting';

function expectLimit(response) {
  const requestId = response.headers['x-request-id'];
  expect(requestId).toMatch(/^[a-f\d-]{36}$/);
  expect(Number(response.headers['retry-after'])).toBeGreaterThan(0);
  expect(response.body).toEqual({
    success: false,
    message: 'Too many registration requests. Try again later.',
    code: 'RATE_LIMITED',
    requestId,
  });
  const records = logs.map((line) => JSON.parse(line));
  expect(records.find((entry) => entry.requestId === requestId)).toMatchObject({
    path: endpoint, statusCode: 429, code: 'RATE_LIMITED',
  });
}

it('limits normalized emails and direct peers before hashing, ignoring forged forwarded headers', async () => {
  const send = (email) => post().send({ fullName, email, password });
  await send('not-an-email').expect(400);
  await post().send([]).expect(400);

  for (let attempt = 0; attempt < 5; attempt += 1) {
    await send('  ACCOUNT@Example.Test  ').expect(201);
  }
  expectLimit(await send('account@example.test').expect(429));
  expect(registerUser).toHaveBeenCalledTimes(5);

  await send('other@example.test').expect(201);
  await send('another@example.test').expect(201);
  const rejected = await send('different@example.test')
    .set('X-Forwarded-For', '192.0.2.10')
    .set('Forwarded', 'for=192.0.2.11')
    .expect(429);
  expectLimit(rejected);
  expect(registerUser).toHaveBeenCalledTimes(7);
  expect(logs.join('')).not.toMatch(/sample passphrase|account@example\.test|192\.0\.2\./);
});
