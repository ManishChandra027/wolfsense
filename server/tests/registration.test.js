import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import app from '../src/app.js';
import { verifyPassword } from '../src/utils/password.js';

const { query, logs } = vi.hoisted(() => ({ query: vi.fn(), logs: [] }));

vi.mock('../src/config/env.js', () => ({ env: { LOG_LEVEL: 'info' } }));
vi.mock('../src/config/logger.js', async (importOriginal) => {
  const { createLogger } = await importOriginal();
  return { logger: createLogger('info', { write: (line) => logs.push(line) }) };
});
vi.mock('../src/db/index.js', () => ({
  getPool: () => ({ query }),
  verifyDatabaseConnection: vi.fn(),
}));
vi.mock('../src/middleware/registration-rate-limit.middleware.js', () => {
  const allow = (_request, _response, next) => next();
  return { registrationGlobalLimit: allow, registrationIpLimit: allow, registrationEmailLimit: allow };
});

const endpoint = '/api/v1/auth/register';
const post = (path = endpoint) => request(app).post(path).set('X-CSRF-Protection', '1');
const credentials = { fullName: 'Example User', email: 'user@example.test', password: '  example password 🐺  ' };
const user = {
  id: 'a5ec5cc0-11d2-4d71-b05f-70cedc77d159',
  fullName: credentials.fullName,
  email: credentials.email,
  isEmailVerified: false,
};

beforeEach(() => {
  query.mockReset().mockResolvedValue({ rows: [user] });
  logs.length = 0;
});

function expectError(response, code) {
  expect(response.body).toMatchObject({
    success: false,
    code,
    requestId: response.headers['x-request-id'],
  });
  expect(response.body.requestId).toMatch(/^[a-f\d-]{36}$/);
}

describe('POST /api/v1/auth/register', () => {
  it.each([8, 128])('accepts a password of %i Unicode code points', async (length) => {
    await post().send({ ...credentials, password: '🐺'.repeat(length) }).expect(201);
    expect(query).toHaveBeenCalledOnce();
  });

  it('normalizes email and name, hashes the exact password, and returns only public fields', async () => {
    const response = await post()
      .send({ ...credentials, fullName: '  Example User  ', email: '  USER@Example.Test  ' }).expect(201);

    expect(response.body).toEqual({
      success: true, message: 'Account created successfully.', data: { user },
    });
    expect(query).toHaveBeenCalledTimes(1);
    const [sql, [fullName, email, passwordHash]] = query.mock.calls[0];
    expect(sql).toContain('SELECT $1, $2, $3 FROM public.app_settings WHERE singleton AND registration_enabled FOR SHARE');
    expect(sql).not.toContain(fullName);
    expect(sql).not.toContain(email);
    expect(fullName).toBe(user.fullName);
    expect(email).toBe(user.email);
    expect(passwordHash).toMatch(/^\$argon2id\$v=19\$m=19456,t=2,p=1\$/);
    expect(await verifyPassword(passwordHash, credentials.password)).toBe(true);
    expect(await verifyPassword(passwordHash, credentials.password.trim())).toBe(false);

    const completion = logs.map((line) => JSON.parse(line)).find(({ requestId }) =>
      requestId === response.headers['x-request-id']);
    expect(completion).toMatchObject({ method: 'POST', path: endpoint, statusCode: 201 });
    for (const secret of [credentials.password, passwordHash, 'password_hash']) {
      expect(response.text + logs.join('')).not.toContain(secret);
    }
    expect(logs.join('')).not.toContain(credentials.email);
    expect(logs.join('')).not.toContain(credentials.fullName);
  });

  it.each([
    ['missing name', { email: credentials.email, password: credentials.password }, 'fullName'],
    ['short name', { ...credentials, fullName: '  ' }, 'fullName'],
    ['oversized name', { ...credentials, fullName: '🐺'.repeat(81) }, 'fullName'],
    ['missing email', { fullName: credentials.fullName, password: credentials.password }, 'email'],
    ['invalid email', { ...credentials, email: 'invalid-email-marker' }, 'email'],
    ['oversized email', { ...credentials, email: `${'a'.repeat(245)}@example.test` }, 'email'],
    ['missing password', { fullName: credentials.fullName, email: credentials.email }, 'password'],
    ['short password', { ...credentials, password: '1234567' }, 'password'],
    ['oversized password', { ...credentials, password: '🐺'.repeat(129) }, 'password'],
    ['invalid Unicode password', { ...credentials, password: 'invalid-password-\uD800' }, 'password'],
    ['non-object body', [], 'body'],
    ['suspension', { ...credentials, isSuspended: false }, 'body'],
    ['role escalation', { ...credentials, role: 'ADMIN' }, 'body'],
    ['unexpected field', { ...credentials, 'private-key-marker': 'private-value-marker' }, 'body'],
  ])('rejects %s before hitting the database', async (_label, body, field) => {
    const response = await post().send(body).expect(400);
    expectError(response, 'VALIDATION_ERROR');
    expect(response.body.details).toEqual([{ field, message: expect.any(String) }]);
    expect(query).not.toHaveBeenCalled();
    for (const marker of ['invalid-email-marker', 'invalid-password-', '1234567', 'private-key-marker', 'private-value-marker', credentials.password, credentials.email, credentials.fullName]) {
      expect(response.text + logs.join('')).not.toContain(marker);
    }
  });

  it('maps the email unique constraint to a safe conflict and correlates its log', async () => {
    query.mockRejectedValueOnce(Object.assign(new Error('private constraint detail'), {
      code: '23505', constraint: 'users_email_key',
    }));

    const response = await post().send(credentials).expect(409);
    expectError(response, 'EMAIL_ALREADY_REGISTERED');
    expect(logs.map((line) => JSON.parse(line))).toEqual([expect.objectContaining({
      requestId: response.body.requestId, path: endpoint, statusCode: 409, code: 'EMAIL_ALREADY_REGISTERED',
    })]);
    expect(response.text + logs.join('')).not.toContain('private constraint detail');
  });

  it('maps a database conflict when two requests insert the same normalized email', async () => {
    const duplicate = Object.assign(new Error('private constraint detail'), {
      code: '23505', constraint: 'users_email_key',
    });
    query.mockResolvedValueOnce({ rows: [user] }).mockRejectedValueOnce(duplicate);

    const responses = await Promise.all([
      post().send(credentials),
      post().send({ ...credentials, email: 'USER@EXAMPLE.TEST' }),
    ]);
    expect(responses.map(({ status }) => status).sort()).toEqual([201, 409]);
    expect(query.mock.calls.map(([, [, email]]) => email)).toEqual([user.email, user.email]);
    const [firstHash, secondHash] = query.mock.calls.map(([, [, , hash]]) => hash);
    expect(firstHash).not.toBe(secondHash);
  });

  it.each([
    { code: 'ECONNRESET' },
    { code: '23505', constraint: 'users_pkey' },
  ])('returns only a safe 500 for database failures', async (errorFields) => {
    const message = 'postgresql://private-user:private-password@private-db/credentials';
    query.mockRejectedValueOnce(Object.assign(new Error(message), errorFields));
    const response = await post().send(credentials).expect(500);
    expectError(response, 'INTERNAL_SERVER_ERROR');
    expect(response.body.message).toBe('Internal server error');
    expect(response.text + logs.join('')).not.toMatch(/private-user|private-password|private-db|users_pkey|password_hash|"stack"/);
  });
});
