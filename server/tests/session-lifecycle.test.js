import jwt from 'jsonwebtoken';
import request from 'supertest';
import { beforeEach, expect, it, vi } from 'vitest';
import app from '../src/app.js';
import { env } from '../src/config/env.js';
import { logoutLimits, refreshLimits } from '../src/middleware/auth-rate-limit.middleware.js';
import { createRefreshToken, signAccessToken } from '../src/utils/token.js';

const { connect, query, transactionQuery, release, logs } = vi.hoisted(() => ({
  connect: vi.fn(), query: vi.fn(), transactionQuery: vi.fn(), release: vi.fn(), logs: [],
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
  getPool: () => ({ connect, query }),
  verifyDatabaseConnection: vi.fn(),
}));

const origin = 'https://app.example.test';
const path = '/api/v1/auth';
const user = {
  id: 'a5ec5cc0-11d2-4d71-b05f-70cedc77d159',
  fullName: 'Current Name',
  email: 'person@example.test',
  isEmailVerified: false,
};
const sessionId = '620da947-6b19-4d3f-bc17-884e4f67a960';
const refresh = createRefreshToken();
const secret = Buffer.from(env.ACCESS_TOKEN_SECRET, 'hex');
const me = (token) => {
  const call = request(app).get(`${path}/me`);
  return token ? call.set('Cookie', `accessToken=${token}`) : call;
};
const post = (action, refreshToken, accessToken) => {
  const cookies = [];
  if (refreshToken) cookies.push(`refreshToken=${refreshToken}`);
  if (accessToken) cookies.push(`accessToken=${accessToken}`);
  return request(app).post(`${path}/${action}`).set('X-CSRF-Protection', '1').set('Cookie', cookies.join('; '));
};

function signed(overrides = {}, key = secret, algorithm = 'HS256') {
  const now = Math.floor(Date.now() / 1_000);
  const claims = {
    sid: sessionId, sub: user.id, iat: now - 1, exp: now + 899,
    iss: 'wolfsense', aud: 'wolfsense-api', ...overrides,
  };
  for (const name of Object.keys(claims)) {
    if (claims[name] === undefined) delete claims[name];
  }
  return jwt.sign(claims, key, { algorithm });
}

function setupSession(overrides = {}) {
  const row = {
    ...user, sessionId, expiresAt: new Date(Date.now() + 121_000),
    revokedAt: null, refreshTokenHash: refresh.hash, ...overrides,
  };
  transactionQuery.mockImplementation(async (sql) => (
    sql.includes('FOR UPDATE') ? { rows: [row] } : { rowCount: 1 }
  ));
  return row;
}

function expectError(response, code) {
  const requestId = response.headers['x-request-id'];
  expect(requestId).toMatch(/^[a-f0-9-]{36}$/);
  expect(response.headers['cache-control']).toBe('no-store');
  expect(response.body).toMatchObject({ success: false, code, requestId });
  expect(logs.map(JSON.parse)).toContainEqual(expect.objectContaining({
    requestId, code, statusCode: response.status,
  }));
}

function expectCleared(response) {
  const cookies = response.headers['set-cookie'];
  expect(cookies).toHaveLength(2);
  for (const [index, [name, cookiePath]] of [['accessToken', '/api/v1'], ['refreshToken', path]].entries()) {
    expect(cookies[index]).toBe(`${name}=; Path=${cookiePath}; Expires=Thu, 01 Jan 1970 00:00:00 GMT; HttpOnly; Secure; SameSite=Lax`);
  }
}

beforeEach(async () => {
  query.mockReset().mockResolvedValue({ rows: [user], rowCount: 1 });
  transactionQuery.mockReset().mockResolvedValue({ rows: [], rowCount: 1 });
  release.mockReset();
  connect.mockReset().mockResolvedValue({ query: transactionQuery, release });
  logs.length = 0;
  await Promise.all([refreshLimits, logoutLimits].map(({ ip }) => ip.resetKey('127.0.0.1')));
});

it('returns fresh public account fields for verified and unverified sessions', async () => {
  const access = signAccessToken(user.id, sessionId);
  const verified = { ...user, fullName: 'Updated Name', isEmailVerified: true };
  query.mockResolvedValueOnce({ rows: [verified] });
  const first = await me(access).expect(200);
  expect(first.body).toEqual({
    success: true, message: 'Account retrieved successfully.', data: { user: verified },
  });
  const second = await me(access).expect(200);
  expect(second.body.data).toEqual({ user });
  expect(second.headers['cache-control']).toBe('no-store');
  const [sql, params] = query.mock.calls[0];
  expect(params).toEqual([sessionId, user.id]);
  expect(sql).toMatch(/JOIN public\.users/);
  expect(sql).toMatch(/s\.revoked_at IS NULL AND s\.expires_at > clock_timestamp/);
  expect(sql).not.toMatch(/password|refresh_token_hash/);
  expect(first.text + second.text + logs.join('')).not.toContain(access);
});

it.each([
  ['missing', () => undefined, 'AUTH_REQUIRED'],
  ['expired', () => signed({ iat: 1, exp: 2 }), 'ACCESS_TOKEN_EXPIRED'],
  ['malformed', () => 'not.a.valid.token', 'INVALID_ACCESS_TOKEN'],
  ['wrong signature', () => signed({}, Buffer.alloc(32)), 'INVALID_ACCESS_TOKEN'],
  ['wrong algorithm', () => signed({}, secret, 'HS384'), 'INVALID_ACCESS_TOKEN'],
  ['wrong issuer', () => signed({ iss: 'other' }), 'INVALID_ACCESS_TOKEN'],
  ['wrong audience', () => signed({ aud: 'other' }), 'INVALID_ACCESS_TOKEN'],
  ['missing subject', () => signed({ sub: undefined }), 'INVALID_ACCESS_TOKEN'],
  ['malformed subject', () => signed({ sub: 'not-a-uuid' }), 'INVALID_ACCESS_TOKEN'],
  ['missing session', () => signed({ sid: undefined }), 'INVALID_ACCESS_TOKEN'],
  ['malformed session', () => signed({ sid: 'not-a-uuid' }), 'INVALID_ACCESS_TOKEN'],
  ['missing expiration', () => signed({ exp: undefined }), 'INVALID_ACCESS_TOKEN'],
  ['future issue time', () => signed({ iat: Math.floor(Date.now() / 1_000) + 30 }), 'INVALID_ACCESS_TOKEN'],
  ['unexpected claims', () => signed({ role: 'admin' }), 'INVALID_ACCESS_TOKEN'],
])('rejects %s access tokens before querying PostgreSQL', async (_label, makeToken, code) => {
  expectError(await me(makeToken()).expect(401), code);
  expect(query).not.toHaveBeenCalled();
});

it('uses a safe 401 when no active session matches, and 500 when PostgreSQL fails', async () => {
  query.mockResolvedValueOnce({ rows: [] }).mockRejectedValueOnce(new Error('private database details'));
  const access = signAccessToken(user.id, sessionId);
  expectError(await me(access).expect(401), 'SESSION_INVALID');
  const failure = await me(access).expect(500);
  expectError(failure, 'INTERNAL_SERVER_ERROR');
  expect(failure.text + logs.join('')).not.toContain('private database details');
});

it('rotates on one client with an expired access token and caps both replacements at session expiry', async () => {
  const session = setupSession();
  const response = await post('refresh', refresh.token, signed({ iat: 1, exp: 2 })).set('Origin', origin).expect(200);
  expect(response.body).toEqual({
    success: true, message: 'Session refreshed successfully.', data: { user },
  });
  expect(response.headers['cache-control']).toBe('no-store');
  const [accessHeader, refreshHeader] = response.headers['set-cookie'];
  const accessToken = /^accessToken=([^;]+)/.exec(accessHeader)[1];
  const replacement = /^refreshToken=([^;]+)/.exec(refreshHeader)[1];
  const expectedExpiry = Math.floor(session.expiresAt.getTime() / 1_000);
  expect(jwt.verify(accessToken, secret)).toMatchObject({ sid: sessionId, sub: user.id, exp: expectedExpiry });
  for (const header of [accessHeader, refreshHeader]) {
    expect(Number(/Max-Age=(\d+)/.exec(header)[1])).toBeLessThanOrEqual(121);
    expect(Number(/Max-Age=(\d+)/.exec(header)[1])).toBeGreaterThan(110);
  }
  expect(replacement).not.toBe(refresh.token);
  expect(transactionQuery.mock.calls).toEqual([
    ['BEGIN ISOLATION LEVEL READ COMMITTED'],
    [expect.stringContaining('FOR UPDATE OF s'), [refresh.hash]],
    [expect.stringContaining('INSERT INTO public.auth_refresh_token_history'), [refresh.hash, sessionId]],
    [expect.stringContaining('SET refresh_token_hash = $1'), [expect.stringMatching(/^[a-f0-9]{64}$/), sessionId, refresh.hash]],
    ['COMMIT'],
  ]);
  expect(transactionQuery.mock.calls[3][0]).not.toMatch(/SET[^\n]*expires_at/);
  expect(release).toHaveBeenCalledExactlyOnceWith(false);
  for (const value of [refresh.token, refresh.hash, replacement, accessToken, env.ACCESS_TOKEN_SECRET]) {
    expect(response.text + logs.join('')).not.toContain(value);
  }
});

it.each([
  [undefined, 'REFRESH_REQUIRED'],
  ['invalid', 'INVALID_REFRESH_TOKEN'],
  ['A'.repeat(42) + 'B', 'INVALID_REFRESH_TOKEN'],
])('rejects missing and noncanonical refresh tokens before acquiring a client', async (token, code) => {
  expectError(await post('refresh', token).expect(401), code);
  expect(connect).not.toHaveBeenCalled();
});

it.each([
  ['unknown token', null, 'INVALID_REFRESH_TOKEN'],
  ['revoked session', { revokedAt: new Date() }, 'SESSION_INVALID'],
  ['expired session', { expiresAt: new Date(0) }, 'SESSION_INVALID'],
])('rejects %s without writing session state', async (_label, overrides, code) => {
  if (overrides) setupSession(overrides);
  const response = await post('refresh', refresh.token).expect(401);
  expectError(response, code);
  expect(response.headers['set-cookie']).toBeUndefined();
  expect(transactionQuery.mock.calls).toHaveLength(3);
  expect(transactionQuery.mock.lastCall).toEqual(['ROLLBACK']);
  expect(release).toHaveBeenCalledExactlyOnceWith(false);
});

it('commits a replay revocation before rejecting and logs a correlated security event', async () => {
  setupSession({ refreshTokenHash: createRefreshToken().hash });
  const response = await post('refresh', refresh.token).expect(401);
  expectError(response, 'REFRESH_TOKEN_REUSED');
  expectCleared(response);
  expect(transactionQuery.mock.calls[2]).toEqual([
    expect.stringContaining('WHERE token_hash = $1 AND session_id = $2'), [refresh.hash, sessionId],
  ]);
  expect(transactionQuery.mock.calls.slice(-2)).toEqual([
    [expect.stringContaining('SET revoked_at'), [sessionId, user.id]],
    ['COMMIT'],
  ]);
  expect(logs.map(JSON.parse)).toContainEqual(expect.objectContaining({
    requestId: response.headers['x-request-id'], event: 'auth_refresh_token_reuse',
  }));
  expect(response.text + logs.join('')).not.toContain(refresh.token);
  expect(response.text + logs.join('')).not.toContain(refresh.hash);
});

it('does not revoke when a changed digest is absent from history under the row lock', async () => {
  setupSession({ refreshTokenHash: createRefreshToken().hash });
  const original = transactionQuery.getMockImplementation();
  transactionQuery.mockImplementation(async (sql) => (
    sql.startsWith('SELECT 1') ? { rowCount: 0 } : original(sql)
  ));
  expectError(await post('refresh', refresh.token).expect(401), 'INVALID_REFRESH_TOKEN');
  expect(transactionQuery.mock.calls.map(([sql]) => sql).join('')).not.toContain('SET revoked_at');
});

it.each(['update', 'expired during update', 'commit', 'rollback'])('rolls back and issues no cookies when %s fails', async (stage) => {
  setupSession();
  const failure = Object.assign(new Error('private pg credentials'), { code: '23505' });
  const original = transactionQuery.getMockImplementation();
  transactionQuery.mockImplementation(async (sql) => {
    if (stage === 'expired during update' && sql.startsWith('UPDATE')) return { rowCount: 0 };
    if ((stage === 'commit' && sql === 'COMMIT') ||
        ((stage === 'update' || stage === 'rollback') && sql.startsWith('UPDATE')) ||
        (stage === 'rollback' && sql === 'ROLLBACK')) throw failure;
    return original(sql);
  });
  const expired = stage === 'expired during update';
  const response = await post('refresh', refresh.token).expect(expired ? 401 : 500);
  expectError(response, expired ? 'SESSION_INVALID' : 'INTERNAL_SERVER_ERROR');
  expect(response.headers['set-cookie']).toBeUndefined();
  expect(response.text + logs.join('')).not.toContain(failure.message);
  expect(transactionQuery.mock.lastCall).toEqual(['ROLLBACK']);
  expect(release).toHaveBeenCalledExactlyOnceWith(stage === 'rollback');
});

it('waits for a successful commit before emitting replacement cookies', async () => {
  setupSession();
  const commitStarted = Promise.withResolvers();
  const finishCommit = Promise.withResolvers();
  const original = transactionQuery.getMockImplementation();
  transactionQuery.mockImplementation(async (sql) => {
    if (sql !== 'COMMIT') return original(sql);
    commitStarted.resolve();
    return finishCommit.promise;
  });
  let responseReceived = false;
  const response = post('refresh', refresh.token).then((result) => {
    responseReceived = true;
    return result;
  });
  await Promise.race([commitStarted.promise, response]);
  try {
    expect(transactionQuery.mock.lastCall).toEqual(['COMMIT']);
    expect(responseReceived).toBe(false);
    expect(release).not.toHaveBeenCalled();
  } finally {
    finishCommit.resolve();
  }
  expect((await response).headers['set-cookie']).toHaveLength(2);
});

it('logs out using a refresh credential with expired access and clears matching cookies on repeat', async () => {
  setupSession();
  const expired = signed({ iat: 1, exp: 2 });
  const response = await post('logout', refresh.token, expired).expect(200);
  expect(response.body).toEqual({ success: true, message: 'Logout successful.' });
  expect(response.headers['cache-control']).toBe('no-store');
  expectCleared(response);
  expect(transactionQuery.mock.calls.slice(-2)).toEqual([
    [expect.stringContaining('SET revoked_at'), [sessionId, user.id]], ['COMMIT'],
  ]);
  setupSession({ revokedAt: new Date() });
  expectCleared(await post('logout', refresh.token, expired).expect(200));
  expect(query).not.toHaveBeenCalled();
});

it('uses verified access as a fallback, handles no credentials, and propagates failed revocation', async () => {
  expectCleared(await post('logout').expect(200));
  expectCleared(await post('logout', 'malformed', 'malformed').expect(200));
  expect(query).not.toHaveBeenCalled();
  expect(connect).not.toHaveBeenCalled();

  const access = signAccessToken(user.id, sessionId);
  expectCleared(await post('logout', createRefreshToken().token, access).expect(200));
  expect(query).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('user_id = $2'), [sessionId, user.id]);
  query.mockRejectedValueOnce(new Error('private revocation failure'));
  const failure = await post('logout', undefined, access).expect(500);
  expectError(failure, 'INTERNAL_SERVER_ERROR');
  expect(failure.headers['set-cookie']).toBeUndefined();
  expect(failure.text + logs.join('')).not.toContain('private revocation failure');
});

it.each(['register', 'login', 'refresh', 'logout'])('requires the CSRF header before %s', async (action) => {
  const response = await request(app).post(`${path}/${action}`).set('Origin', origin).expect(403);
  expectError(response, 'CSRF_HEADER_REQUIRED');
  expect(connect).not.toHaveBeenCalled();
  expect(query).not.toHaveBeenCalled();
});

it.each([
  ['null', 'same-origin', 'UNTRUSTED_ORIGIN'],
  ['https://app.example.test.other.test', 'same-origin', 'UNTRUSTED_ORIGIN'],
  [origin, 'cross-site', 'CROSS_SITE_REQUEST'],
])('rejects origin %s or unexpected Fetch Metadata before database access', async (requestOrigin, site, code) => {
  const response = await post('refresh', refresh.token).set('Origin', requestOrigin).set('Sec-Fetch-Site', site).expect(403);
  expectError(response, code);
  expect(connect).not.toHaveBeenCalled();
});

it.each([['logout', 30], ['refresh', 60]])('throttles %s by direct IP and keeps separate action counters', async (action, limit) => {
  const otherAction = action === 'logout' ? 'refresh' : 'logout';
  for (let attempt = 0; attempt < limit; attempt += 1) {
    await post(action).expect(action === 'logout' ? 200 : 401);
  }
  const blocked = await post(action, refresh.token).set('X-Forwarded-For', '192.0.2.10').expect(429);
  expectError(blocked, 'RATE_LIMITED');
  expect(Number(blocked.headers['retry-after'])).toBeGreaterThan(0);
  await post(otherAction).expect(otherAction === 'logout' ? 200 : 401);
  expect(connect).not.toHaveBeenCalled();
});
