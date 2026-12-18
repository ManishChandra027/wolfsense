import request from 'supertest';
import { beforeEach, expect, it, vi } from 'vitest';
import app from '../src/app.js';
import { env } from '../src/config/env.js';
import { verificationAttemptLimits, verificationSendLimits } from '../src/middleware/auth-rate-limit.middleware.js';
import { requireVerifiedUser } from '../src/middleware/requireVerifiedUser.middleware.js';
import { hashOtp as digest } from '../src/utils/otp.js';
import { signAccessToken } from '../src/utils/token.js';

const { poolQuery, txQuery, connect, release, sendMail, createTransport, logs } = vi.hoisted(() => ({
  poolQuery: vi.fn(), txQuery: vi.fn(), connect: vi.fn(), release: vi.fn(),
  sendMail: vi.fn(), createTransport: vi.fn(), logs: [],
}));

vi.mock('nodemailer', () => ({ default: { createTransport } }));
vi.mock('../src/config/env.js', async () => {
  const { randomBytes } = await import('node:crypto');
  return {
    env: {
      NODE_ENV: 'test', LOG_LEVEL: 'info',
      ACCESS_TOKEN_SECRET: randomBytes(32).toString('hex'),
      OTP_HMAC_SECRET: randomBytes(32).toString('hex'),
      SMTP_HOST: 'smtp.example.test', SMTP_PORT: 587, SMTP_SECURE: false, SMTP_FROM: 'mail@example.test',
      SMTP_USER: 'private-smtp-user', SMTP_PASS: 'private-smtp-password',
      AUTH_TRUSTED_ORIGINS: ['https://app.example.test'],
    },
  };
});
vi.mock('../src/db/index.js', () => ({
  getPool: () => ({ query: poolQuery, connect }),
  verifyDatabaseConnection: vi.fn(),
}));
vi.mock('../src/config/logger.js', async (importOriginal) => {
  const { createLogger } = await importOriginal();
  return { logger: createLogger('info', { write: (line) => logs.push(line) }) };
});

const account = {
  id: 'a5ec5cc0-11d2-4d71-b05f-70cedc77d159', email: 'wolf@example.test', fullName: 'Example User',
  isEmailVerified: false,
};
const sessionId = '620da947-6b19-4d3f-bc17-884e4f67a960';
const challengeId = 'b7b943b1-2f20-4042-8f0d-d1feb14417e6';
const otp = '000273';
const now = new Date('2026-12-05T12:00:00Z');
const destination = account.email;
let lockedAccount, recent, outstanding, failures;

const getHash = (otpValue, userId = account.id, id = challengeId) =>
  digest({ otp: otpValue, userId, challengeId: id, purpose: 'email_verification' });
const endpoint = (action) => `/api/v1/auth/${action}`;
const post = (action, { csrf = true, authenticated = true } = {}) => {
  const call = request(app).post(endpoint(action));
  if (csrf) call.set('X-CSRF-Protection', '1');
  if (authenticated) call.set('Cookie', `accessToken=${signAccessToken(account.id, sessionId)}`);
  return call;
};
const send = (options) => post('send-verification-otp', options);
const verify = (value = otp) => post('verify-email').send({ otp: value });

function expectError(response, code) {
  const requestId = response.headers['x-request-id'];
  expect(requestId).toMatch(/^[a-f0-9-]{36}$/);
  expect(response.body).toMatchObject({ success: false, code, requestId });
  expect(response.headers['cache-control']).toBe('no-store');
  expect(logs.map(JSON.parse)).toContainEqual(expect.objectContaining({
    requestId, code, statusCode: response.status,
  }));
}

function txCall(fragment) {
  return txQuery.mock.calls.find(([sql]) => sql.includes(fragment));
}

beforeEach(async () => {
  lockedAccount = { ...account };
  recent = [];
  outstanding = {
    id: challengeId, email: account.email, otpHash: getHash(otp),
    attempts: 0, expiresAt: new Date(now.getTime() + 600_000),
  };
  failures = { attempts: 0, oldestLastFailure: null };
  poolQuery.mockReset().mockResolvedValue({ rows: [account] });
  txQuery.mockReset().mockImplementation(async (sql) => {
    if (sql.includes('FOR NO KEY UPDATE')) return { rows: lockedAccount ? [lockedAccount] : [] };
    if (sql === 'SELECT clock_timestamp() AS now') return { rows: [{ now }] };
    if (sql.includes('ORDER BY created_at')) return { rows: recent };
    if (sql.includes('FOR UPDATE')) return { rows: outstanding ? [outstanding] : [] };
    if (sql.includes('SUM(attempts)')) return { rows: [failures] };
    if (sql.includes('RETURNING consumed_at')) return { rows: [{ consumedAt: now }], rowCount: 1 };
    if (sql.includes('UPDATE public.users')) return { rows: [{ ...lockedAccount, isEmailVerified: true }] };
    return { rowCount: 1 };
  });
  release.mockReset();
  connect.mockReset().mockResolvedValue({ query: txQuery, release });
  createTransport.mockReturnValue({ sendMail });
  sendMail.mockReset().mockResolvedValue({ accepted: [destination] });
  logs.length = 0;
  await Promise.all([verificationSendLimits, verificationAttemptLimits].map(({ ip }) => ip.resetKey('127.0.0.1')));
});

it.each(['send-verification-otp', 'verify-email'])('requires authentication and CSRF for %s', async (action) => {
  expectError(await post(action, { authenticated: false }).expect(401), 'AUTH_REQUIRED');
  expectError(await post(action, { csrf: false }).expect(403), 'CSRF_HEADER_REQUIRED');
  expectError(await post(action).set('Origin', 'null').expect(403), 'UNTRUSTED_ORIGIN');
  expect(connect).not.toHaveBeenCalled();
  expect(poolQuery).not.toHaveBeenCalled();
  expect(sendMail).not.toHaveBeenCalled();
});

it('accepts an empty request, invalidates the previous challenge, and sends the registered email after commit', async () => {
  // Preserve a recent history row older than the cooldown.
  recent = [{ id: challengeId, otpHash: getHash(otp), createdAt: new Date(now - 61_000) }];
  sendMail.mockImplementation(async (mail) => {
    expect(txQuery.mock.lastCall).toEqual(['COMMIT']);
    expect(release).toHaveBeenCalledExactlyOnceWith(false);
    return { accepted: [mail.to.address] };
  });
  const result = await send().set('Origin', 'https://app.example.test').expect(200);
  expect(result.body).toEqual({
    success: true, message: 'Verification code sent.', data: { expiresIn: 600, resendAfter: 60 },
  });
  expect(createTransport).toHaveBeenCalledWith(expect.objectContaining({
    secure: false, requireTLS: true, forceAuth: true, debug: false, logger: false,
    tls: { minVersion: 'TLSv1.2', rejectUnauthorized: true }, disableFileAccess: true, disableUrlAccess: true,
  }));
  const [mail] = sendMail.mock.calls[0];
  const issuedOtp = /\b[0-9]{6}\b/.exec(mail.text)[0];
  expect(issuedOtp).not.toBe(otp);
  expect(mail.from).toEqual({ name: 'WolfSense', address: 'mail@example.test' });
  expect(mail.to).toEqual({ address: destination, name: '' });
  expect(mail.html).toContain(issuedOtp);
  expect(mail.signal).toBeInstanceOf(AbortSignal);
  const invalidate = txCall('SET invalidated_at');
  const insert = txCall('INSERT INTO public.email_verification_challenges');
  expect(txQuery.mock.calls.indexOf(invalidate)).toBeLessThan(txQuery.mock.calls.indexOf(insert));
  expect(invalidate[0]).toContain('consumed_at IS NULL AND invalidated_at IS NULL');
  const [, [id, userId, email, hash, createdAt, expiresAt]] = insert;
  expect([userId, email, hash, createdAt, expiresAt]).toEqual([
    account.id, destination, getHash(issuedOtp, userId, id), now, new Date(now.getTime() + 600_000),
  ]);
  for (const sensitive of [issuedOtp, hash, env.OTP_HMAC_SECRET, env.SMTP_USER, env.SMTP_PASS, mail.text, destination]) {
    expect(result.text + logs.join('')).not.toContain(sensitive);
  }
});

it('rejects a recipient supplied by the client without accessing the challenge store', async () => {
  expectError(await send().send({ email: 'untrusted@example.test' }).expect(400), 'VALIDATION_ERROR');
  expect(connect).not.toHaveBeenCalled();
  expect(sendMail).not.toHaveBeenCalled();
});

it('returns success for already verified users without mail or token reissue', async () => {
  lockedAccount.isEmailVerified = true;
  const sent = await send().expect(200);
  const verified = await verify().expect(200);
  expect(sent.body).toMatchObject({ message: 'Email is already verified.', data: { alreadyVerified: true } });
  expect(verified.body).toMatchObject({ message: 'Email is already verified.', data: { user: lockedAccount } });
  expect(verified.headers['set-cookie']).toBeUndefined();
  expect(txQuery.mock.calls).toHaveLength(6); // BEGIN, account lookup, COMMIT for each endpoint
  expect(sendMail).not.toHaveBeenCalled();
});

it('returns a safe 503 without creating a challenge when SMTP is disabled', async () => {
  const host = env.SMTP_HOST;
  env.SMTP_HOST = undefined;
  try {
    expectError(await send().expect(503), 'EMAIL_SERVICE_UNAVAILABLE');
    expect(txCall('INSERT')).toBeUndefined();
    expect(sendMail).not.toHaveBeenCalled();
  } finally {
    env.SMTP_HOST = host;
  }
});

it.each([
  [1, 30_000, 'OTP_RESEND_COOLDOWN', 30],
  [5, 61_000, 'OTP_SEND_LIMIT', 3295],
])('enforces the database cooldown and rolling send quota', async (count, age, code, retryAfter) => {
  recent = Array.from({ length: count }, (_, i) => ({ createdAt: new Date(now - age * (i + 1)) }));
  const response = await send().expect(429);
  expectError(response, code);
  expect(Number(response.headers['retry-after'])).toBe(retryAfter);
  expect(txCall('ORDER BY created_at')[1]).toEqual([account.id, new Date(now - 3_600_000), 5]);
  expect(txCall('INSERT')).toBeUndefined();
  expect(sendMail).not.toHaveBeenCalled();
});

it.each(['rejected', 'timeout', 'unaccepted'])('invalidates only the failed challenge when SMTP is %s', async (failure) => {
  if (failure === 'unaccepted') sendMail.mockResolvedValueOnce({ accepted: [] });
  if (failure === 'rejected') sendMail.mockRejectedValueOnce(new Error('private SMTP failure'));
  const timeout = failure === 'timeout' ? vi.spyOn(AbortSignal, 'timeout') : null;
  if (timeout) {
    timeout.mockImplementationOnce(() => {
      const controller = new AbortController();
      setImmediate(() => controller.abort());
      return controller.signal;
    });
    sendMail.mockImplementationOnce(({ signal }) => new Promise((_resolve, reject) => {
      signal.addEventListener('abort', () => reject(new Error('private SMTP failure')), { once: true });
    }));
  }
  try {
    const response = await send().expect(503);
    expectError(response, 'EMAIL_DELIVERY_FAILED');
    const id = txCall('INSERT INTO public.email_verification_challenges')[1][0];
    expect(poolQuery.mock.lastCall).toEqual([
      expect.stringContaining('WHERE user_id = $1 AND id = $2 AND consumed_at IS NULL AND invalidated_at IS NULL'),
      [account.id, id],
    ]);
    if (timeout) expect(timeout).toHaveBeenCalledWith(10_000);
    expect(response.text + logs.join('')).not.toContain('private SMTP failure');
  } finally {
    timeout?.mockRestore();
  }
});

it.each([{ otp: 123456 }, { otp: '01234' }, { otp: ' 012345' }, { otp: '１２３４５６' }, { otp, userId: account.id }, {}])(
  'rejects malformed OTP input before opening a transaction', async (body) => {
    const response = await post('verify-email').send(body).expect(400);
    expectError(response, 'VALIDATION_ERROR');
    expect(connect).not.toHaveBeenCalled();
    expect(response.text + logs.join('')).not.toContain(otp);
  },
);

it('atomically consumes an OTP with leading zeros and updates the public user', async () => {
  const result = await verify().expect(200);
  expect(result.body).toEqual({
    success: true, message: 'Email verified successfully.', data: { user: { ...account, isEmailVerified: true } },
  });
  expect(result.headers['set-cookie']).toBeUndefined();
  expect(txCall('FOR NO KEY UPDATE')[1]).toEqual([account.id]);
  expect(txCall('FOR UPDATE')[1]).toEqual([account.id]);
  expect(txCall('SET consumed_at')[1]).toEqual([challengeId]);
  expect(txCall('UPDATE public.users')[1]).toEqual([account.id, now]);
  expect(txQuery.mock.lastCall).toEqual(['COMMIT']);
  expect(result.text + logs.join('')).not.toContain(otp);
});

it.each([[0, 400, 'OTP_INVALID'], [4, 429, 'OTP_ATTEMPTS_EXHAUSTED']])(
  'commits an incorrect attempt from count %s and invalidates at the limit', async (attempts, status, code) => {
    outstanding.attempts = attempts;
    const response = await verify('909090').expect(status);
    expectError(response, code);
    expect(txCall('attempts = attempts + 1')[1]).toEqual([challengeId, attempts === 4]);
    expect(txQuery.mock.lastCall).toEqual(['COMMIT']);
    expect(txCall('UPDATE public.users')).toBeUndefined();
  },
);

it('rejects verification at the persistent account limit before checking a replacement code', async () => {
  failures = { attempts: 10, oldestLastFailure: new Date(now - 10_000) };
  const response = await verify().expect(429);
  expectError(response, 'OTP_VERIFICATION_LIMIT');
  expect(response.headers['retry-after']).toBe('3590');
  expect(txCall('SUM(attempts)')[1]).toEqual([account.id, new Date(now - 3_600_000)]);
  expect(txCall('SET consumed_at')).toBeUndefined();
});

it.each(['expired', 'invalidated or consumed', 'changed email', 'different HMAC identity'])(
  'rejects an %s challenge', async (state) => {
    if (state === 'expired') outstanding.expiresAt = now;
    if (state === 'invalidated or consumed') outstanding = null;
    if (state === 'changed email') outstanding.email = 'old@example.test';
    if (state === 'different HMAC identity') outstanding.otpHash = getHash(otp, sessionId);
    expectError(await verify().expect(400), 'OTP_INVALID');
    expect(txCall('SET consumed_at')).toBeUndefined();
    expect(txCall('UPDATE public.users')).toBeUndefined();
  },
);

it('rolls back a consumed code when updating the account fails and releases the client', async () => {
  const implementation = txQuery.getMockImplementation();
  txQuery.mockImplementation(async (sql) => {
    if (sql.includes('UPDATE public.users')) throw new Error('private PostgreSQL error');
    return implementation(sql);
  });
  const response = await verify().expect(500);
  expectError(response, 'INTERNAL_SERVER_ERROR');
  expect(txCall('SET consumed_at')).toBeDefined();
  expect(txQuery.mock.lastCall).toEqual(['ROLLBACK']);
  expect(release).toHaveBeenCalledExactlyOnceWith(false);
  expect(response.text + logs.join('')).not.toContain('private PostgreSQL error');
});

it('allows verified users and rejects missing or unverified authenticated identity', () => {
  const next = vi.fn();
  expect(() => requireVerifiedUser({ body: { isEmailVerified: true } }, null, next)).toThrow(
    expect.objectContaining({ statusCode: 401, code: 'AUTH_REQUIRED' }),
  );
  expect(() => requireVerifiedUser({ auth: { userId: account.id, user: account } }, null, next)).toThrow(
    expect.objectContaining({ statusCode: 403, code: 'EMAIL_NOT_VERIFIED' }),
  );
  requireVerifiedUser({ auth: { userId: account.id, user: { ...account, isEmailVerified: true } } }, null, next);
  expect(next).toHaveBeenCalledOnce();
});

it.each([['send-verification-otp', 20], ['verify-email', 60]])(
  'limits %s by direct IP before database access and keeps separate route counters', async (action, limit) => {
    const other = action === 'verify-email' ? 'send-verification-otp' : 'verify-email';
    for (let attempt = 0; attempt < limit; attempt += 1) {
      await post(action, { authenticated: false }).expect(401);
    }
    const response = await post(action).set('X-Forwarded-For', '192.0.2.25').expect(429);
    expectError(response, 'RATE_LIMITED');
    expect(Number(response.headers['retry-after'])).toBeGreaterThan(0);
    await post(other, { authenticated: false }).expect(401);
    expect(poolQuery).not.toHaveBeenCalled();
    expect(sendMail).not.toHaveBeenCalled();
  },
);
