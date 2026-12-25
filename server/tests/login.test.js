import { createHash } from 'node:crypto';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import { beforeAll, beforeEach, expect, it, vi } from 'vitest';
import app from '../src/app.js';
import { env } from '../src/config/env.js';
import { loginLimits } from '../src/middleware/auth-rate-limit.middleware.js';
import { hashPassword } from '../src/utils/password.js';

const { query, transactionQuery, connect, release, logs } = vi.hoisted(() => ({
  query: vi.fn(), transactionQuery: vi.fn(), connect: vi.fn(), release: vi.fn(), logs: [],
}));

vi.mock('../src/config/env.js', async () => {
  const { randomBytes } = await import('node:crypto');
  return {
    env: {
      NODE_ENV: 'production',
      LOG_LEVEL: 'info',
      ACCESS_TOKEN_SECRET: randomBytes(32).toString('hex'),
      AUTH_TRUSTED_ORIGINS: ['https://app.example.test'],
    },
  };
});
vi.mock('../src/config/logger.js', async (importOriginal) => {
  const { createLogger } = await importOriginal();
  return { logger: createLogger('info', { write: (line) => logs.push(line) }) };
});
vi.mock('../src/db/index.js', () => ({
  getPool: () => ({ query, connect }),
  verifyDatabaseConnection: vi.fn(),
}));

const endpoint = '/api/v1/auth/login';
const post = (path = endpoint) => request(app).post(path).set('X-CSRF-Protection', '1');
const credentials = { email: 'login@example.test', password: '  login passphrase 🐺  ' };
const account = {
  id: 'a5ec5cc0-11d2-4d71-b05f-70cedc77d159',
  fullName: 'Example User',
  email: credentials.email,
  emailVerifiedAt: null,
  role: 'USER',
};
const publicUser = {
  id: account.id, fullName: account.fullName, email: account.email, role: account.role, isEmailVerified: false,
};
let passwordHash;

beforeAll(async () => {
  passwordHash = await hashPassword(credentials.password);
});

beforeEach(async () => {
  await loginLimits.ip.resetKey('127.0.0.1');
  await loginLimits.email.resetKey(credentials.email);
  query.mockReset().mockResolvedValue({ rows: [{ id: account.id, passwordHash }] });
  transactionQuery.mockReset().mockImplementation(async (sql, values) => {
    if (sql.includes('FOR NO KEY UPDATE')) return { rows: [{ ...account, passwordHash }] };
    if (sql.includes('INSERT INTO public.auth_sessions')) {
      const [id, , , expiresAt] = values;
      return { rows: [{ id, expiresAt }] };
    }
    return { rows: [] };
  });
  release.mockReset();
  connect.mockReset().mockResolvedValue({ query: transactionQuery, release });
  logs.length = 0;
});

function cookie(response, name) {
  const header = response.headers['set-cookie'].find((value) => value.startsWith(`${name}=`));
  const [pair, ...attributes] = header.split('; ');
  expect(attributes).toContain('HttpOnly');
  expect(attributes).toContain('Secure');
  expect(attributes).toContain('SameSite=Lax');
  expect(attributes.some((attribute) => attribute.startsWith('Domain='))).toBe(false);
  return { token: pair.slice(name.length + 1), attributes };
}

function expectError(response, code) {
  const requestId = response.headers['x-request-id'];
  expect(requestId).toMatch(/^[a-f\d-]{36}$/);
  expect(response.body).toMatchObject({ requestId, success: false, code });
  expect(response.headers['set-cookie']).toBeUndefined();
  expect(logs.map((line) => JSON.parse(line)).find((entry) => entry.requestId === requestId))
    .toMatchObject({ method: 'POST', path: endpoint, statusCode: response.status, code });
}

it('normalizes email, preserves the password, persists only the refresh hash, and issues restricted cookies', async () => {
  const response = await post()
    .set('Origin', 'https://app.example.test')
    .send({ ...credentials, email: '  LOGIN@EXAMPLE.TEST  ' }).expect(200);
  expect(response.headers['cache-control']).toBe('no-store');
  expect(response.body).toEqual({
    success: true, message: 'Login successful.', data: { user: publicUser },
  });
  expect(query).toHaveBeenCalledTimes(1);
  expect(query.mock.calls[0]).toEqual([expect.stringContaining('WHERE email = $1'), [credentials.email]]);
  expect(transactionQuery.mock.calls[0]).toEqual(['BEGIN ISOLATION LEVEL READ COMMITTED']);
  expect(transactionQuery.mock.calls[1]).toEqual([expect.stringContaining('FOR NO KEY UPDATE'), [account.id]]);
  const [sql, [sid, userId, storedHash, expiresAt]] = transactionQuery.mock.calls[2];
  expect(transactionQuery.mock.lastCall).toEqual(['COMMIT']);
  expect(release).toHaveBeenCalledExactlyOnceWith(false);
  expect(sql).toContain('VALUES ($1, $2, $3, $4)');
  expect(userId).toBe(account.id);
  expect(expiresAt.getTime()).toBeGreaterThan(Date.now() + 604_790_000);
  expect(expiresAt.getTime()).toBeLessThanOrEqual(Date.now() + 604_800_000);

  const access = cookie(response, 'accessToken');
  const refresh = cookie(response, 'refreshToken');
  expect(access.attributes).toEqual(expect.arrayContaining(['Path=/api/v1', 'Max-Age=900']));
  expect(refresh.attributes).toEqual(expect.arrayContaining(['Path=/api/v1/auth', 'Max-Age=604800']));
  expect(refresh.token).toMatch(/^[\w-]{43}$/);
  expect(Buffer.from(refresh.token, 'base64url')).toHaveLength(32);
  expect(storedHash).toBe(createHash('sha256').update(refresh.token).digest('hex'));
  const claims = jwt.verify(access.token, Buffer.from(env.ACCESS_TOKEN_SECRET, 'hex'), {
    algorithms: ['HS256'], issuer: 'wolfsense', audience: 'wolfsense-api', subject: account.id,
  });
  expect(claims).toEqual({
    sub: account.id, sid, iat: expect.any(Number), exp: claims.iat + 900,
    iss: 'wolfsense', aud: 'wolfsense-api',
  });
  expect(logs.map((line) => JSON.parse(line))).toEqual([expect.objectContaining({
    requestId: response.headers['x-request-id'], path: endpoint, statusCode: 200,
  })]);
  for (const value of [access.token, refresh.token, storedHash, passwordHash, credentials.password, env.ACCESS_TOKEN_SECRET]) {
    expect(response.text + logs.join('')).not.toContain(value);
  }
  expect(logs.join('')).not.toContain(credentials.email);
});

it('allows verified accounts and creates different sessions and refresh tokens on repeat login', async () => {
  const run = transactionQuery.getMockImplementation();
  transactionQuery.mockImplementation(async (sql, values) => (
    sql.includes('FOR NO KEY UPDATE')
      ? { rows: [{ ...account, passwordHash, emailVerifiedAt: new Date() }] }
      : run(sql, values)
  ));
  const first = await post().send(credentials).expect(200);
  const second = await post().send(credentials).expect(200);
  expect(first.body.data.user).toEqual({ ...publicUser, isEmailVerified: true });
  expect(second.body.data.user).toEqual(first.body.data.user);
  expect(cookie(first, 'refreshToken').token).not.toBe(cookie(second, 'refreshToken').token);
  const sessions = transactionQuery.mock.calls.filter(([sql]) => sql.includes('INSERT')).map(([, values]) => values);
  expect(sessions).toHaveLength(2);
  expect(sessions[0][0]).not.toBe(sessions[1][0]);
  expect(sessions[0][2]).not.toBe(sessions[1][2]);
});

it('returns the same public failure for the wrong password and an unknown email', async () => {
  const wrong = await post()
    .send({ ...credentials, password: credentials.password.trim() }).expect(401);
  query.mockResolvedValueOnce({ rows: [] });
  const unknown = await post().send(credentials).expect(401);
  const { requestId: _wrongId, ...wrongBody } = wrong.body;
  const { requestId: _unknownId, ...unknownBody } = unknown.body;
  expect(wrongBody).toEqual(unknownBody);
  expectError(wrong, 'INVALID_CREDENTIALS');
  expectError(unknown, 'INVALID_CREDENTIALS');
  expect(query).toHaveBeenCalledTimes(2);
});

it.each([
  [{ email: credentials.email }, 'password'],
  [{ ...credentials, email: 'invalid-email' }, 'email'],
  [{ ...credentials, password: '' }, 'password'],
  [{ ...credentials, password: '🐺'.repeat(129) }, 'password'],
  [{ ...credentials, tokenLeakMarker: 'private-marker' }, 'body'],
])('validates the login body before calling the repository for field %s', async (body, field) => {
  const response = await post().send(body).expect(400);
  expectError(response, 'VALIDATION_ERROR');
  expect(response.body.details).toEqual([{ field, message: expect.any(String) }]);
  expect(response.text + logs.join('')).not.toMatch(/tokenLeakMarker|private-marker|invalid-email|login passphrase/);
  expect(query).not.toHaveBeenCalled();
});

it.each(['https://app.example.test.attacker.test', 'null'])('rejects untrusted browser Origin %s', async (origin) => {
  const response = await post().set('Origin', origin).send(credentials).expect(403);
  expectError(response, 'UNTRUSTED_ORIGIN');
  expect(query).not.toHaveBeenCalled();
});

it.each(['lookup', 'persistence', 'signing', 'commit'])('returns a safe 500 after a %s failure', async (stage) => {
  const failure = new Error('raw private infrastructure error');
  if (stage === 'lookup') query.mockRejectedValueOnce(failure);
  if (stage === 'persistence' || stage === 'commit') {
    const run = transactionQuery.getMockImplementation();
    transactionQuery.mockImplementation(async (sql, values) => {
      if (stage === 'commit' ? sql === 'COMMIT' : sql.includes('INSERT')) throw failure;
      return run(sql, values);
    });
  }
  const signer = stage === 'signing' ? vi.spyOn(jwt, 'sign').mockImplementationOnce(() => { throw failure; }) : null;
  try {
    const response = await post().send(credentials).expect(500);
    expectError(response, 'INTERNAL_SERVER_ERROR');
    expect(response.text + logs.join('')).not.toContain(failure.message);
    expect(query).toHaveBeenCalledTimes(1);
    if (stage !== 'lookup') expect(transactionQuery.mock.lastCall).toEqual(['ROLLBACK']);
  } finally {
    signer?.mockRestore();
  }
});

it('rejects the old password if the locked account hash has changed since verification', async () => {
  transactionQuery.mockResolvedValueOnce({ rows: [] }).mockResolvedValueOnce({
    rows: [{ ...account, passwordHash: await hashPassword('a different password') }],
  });
  expectError(await post().send(credentials).expect(401), 'INVALID_CREDENTIALS');
  expect(transactionQuery.mock.calls).toEqual([
    ['BEGIN ISOLATION LEVEL READ COMMITTED'],
    [expect.stringContaining('FOR NO KEY UPDATE'), [account.id]],
    ['ROLLBACK'],
  ]);
});

it('throttles normalized email and the socket IP independently of registration and forwarded headers', async () => {
  query.mockResolvedValue({ rows: [] });
  for (let attempt = 0; attempt < 8; attempt += 1) {
    await post().send(credentials).expect(401);
  }
  const blockedEmail = await post()
    .send({ ...credentials, email: '  LOGIN@EXAMPLE.TEST  ' }).expect(429);
  expectError(blockedEmail, 'RATE_LIMITED');
  expect(Number(blockedEmail.headers['retry-after'])).toBeGreaterThan(0);
  expect(query).toHaveBeenCalledTimes(8);

  for (let attempt = 0; attempt < 21; attempt += 1) {
    await post().send({ email: 'bad-email' }).expect(400);
  }
  const blockedIp = await post()
    .set('X-Forwarded-For', '192.0.2.10')
    .send({ ...credentials, email: 'another@example.test' }).expect(429);
  expectError(blockedIp, 'RATE_LIMITED');
  expect(Number(blockedIp.headers['retry-after'])).toBeGreaterThan(0);
  expect(query).toHaveBeenCalledTimes(8);

  query.mockResolvedValueOnce({ rows: [publicUser] });
  await post('/api/v1/auth/register')
    .send({ ...credentials, fullName: account.fullName }).expect(201);
});
