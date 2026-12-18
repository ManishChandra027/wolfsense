import { createHash } from 'node:crypto';
import request from 'supertest';
import { beforeEach, expect, it, vi } from 'vitest';
import app from '../src/app.js';
import { env } from '../src/config/env.js';
import { forgotPasswordLimits, resetOtpLimits, resetPasswordLimits } from '../src/middleware/auth-rate-limit.middleware.js';
import { drainPasswordResetDeliveries } from '../src/services/password-reset.service.js';
import { hashOtp } from '../src/utils/otp.js';
import { hashPassword, verifyPassword } from '../src/utils/password.js';
import { createRefreshToken, createResetToken } from '../src/utils/token.js';

const { poolQuery, txQuery, connect, release, sendMail, logs } = vi.hoisted(() => ({
  poolQuery: vi.fn(), txQuery: vi.fn(), connect: vi.fn(), release: vi.fn(), sendMail: vi.fn(), logs: [],
}));

vi.mock('nodemailer', () => ({ default: { createTransport: () => ({ sendMail }) } }));
vi.mock('../src/config/env.js', async () => {
  const { randomBytes } = await import('node:crypto');
  return {
    env: {
      NODE_ENV: 'production', LOG_LEVEL: 'info',
      ACCESS_TOKEN_SECRET: randomBytes(32).toString('hex'),
      OTP_HMAC_SECRET: randomBytes(32).toString('hex'),
      AUTH_TRUSTED_ORIGINS: ['https://app.example.test'],
      SMTP_HOST: 'smtp.example.test', SMTP_PORT: 587, SMTP_SECURE: false,
      SMTP_USER: 'private-smtp-user', SMTP_PASS: 'private-smtp-password', SMTP_FROM: 'mail@example.test',
    },
  };
});
vi.mock('../src/config/logger.js', async (importOriginal) => {
  const { createLogger } = await importOriginal();
  return { logger: createLogger('info', { write: (line) => logs.push(line) }) };
});
vi.mock('../src/db/index.js', () => ({
  getPool: () => ({ query: poolQuery, connect }),
  verifyDatabaseConnection: vi.fn(),
}));
vi.mock('../src/utils/password.js', async (importOriginal) => {
  const actual = await importOriginal();
  return { ...actual, hashPassword: vi.fn(actual.hashPassword) };
});

const user = { id: 'a5ec5cc0-11d2-4d71-b05f-70cedc77d159', email: 'recover@example.test' };
const otherEmail = 'another@example.test';
const challengeId = 'b7b943b1-2f20-4042-8f0d-d1feb14417e6';
const reset = createResetToken();
const otp = '048719';
const newPassword = '  new passphrase 🐺 with spaces  ';
const digest = (value, purpose = 'password_reset', userId = user.id, id = challengeId) =>
  hashOtp({ otp: value, purpose, userId, challengeId: id });
const accepted = {
  success: true,
  message: 'If an account exists for this email, a password reset code will be sent.',
};
const resetPath = '/api/v1/auth/reset-password';
const post = (action, csrf = true) => {
  const call = request(app).post(`/api/v1/auth/${action}`);
  return csrf ? call.set('X-CSRF-Protection', '1') : call;
};
const forgot = (email = user.email) => post('forgot-password').send({ email });
const verify = (value = otp, email = user.email) => post('verify-reset-otp').send({ email, otp: value });
const submit = (token, password = newPassword) => {
  const call = post('reset-password').send({ newPassword: password });
  return token ? call.set('Cookie', `passwordResetToken=${token}`) : call;
};
const txCall = (part) => txQuery.mock.calls.find(([sql]) => sql.includes(part));

function expectError(response, code) {
  const requestId = response.headers['x-request-id'];
  expect(requestId).toMatch(/^[a-f0-9-]{36}$/);
  expect(response.body).toMatchObject({ success: false, code, requestId });
  expect(response.headers['cache-control']).toBe('no-store');
  expect(logs.map(JSON.parse)).toContainEqual(expect.objectContaining({ requestId, code, statusCode: response.status }));
}

let now, current, recent, pending, failures, allowCredential, failureAt, staleCredential;
beforeEach(async () => {
  now = new Date();
  current = { ...user };
  recent = [];
  pending = { id: challengeId, otpHash: digest(otp), attempts: 0, expiresAt: new Date(now.getTime() + 600_000) };
  failures = 0;
  allowCredential = true;
  failureAt = undefined;
  staleCredential = false;

  poolQuery.mockReset().mockImplementation(async (sql, [value]) => {
    if (sql.includes('FROM public.users WHERE email')) return { rows: value === user.email ? [{ id: user.id }] : [] };
    if (sql.includes('JOIN public.users')) {
      return { rows: value === reset.hash && allowCredential ? [{ id: challengeId, userId: user.id }] : [] };
    }
    return { rowCount: 1 };
  });
  txQuery.mockReset().mockImplementation(async (sql) => {
    if (failureAt && sql.includes(failureAt)) throw new Error('private database failure');
    if (sql.includes('FOR NO KEY UPDATE')) return { rows: current ? [current] : [] };
    if (sql === 'SELECT clock_timestamp() AS now') return { rows: [{ now }] };
    if (sql.includes('ORDER BY created_at')) return { rows: recent };
    if (sql.includes('otp_verified_at IS NULL') && sql.includes('FOR UPDATE')) return { rows: pending ? [pending] : [] };
    if (sql.includes('SUM(attempts)')) return { rows: [{ attempts: failures }] };
    if (sql.includes('FOR UPDATE OF c')) return { rows: staleCredential ? [] : [{ id: challengeId }] };
    if (sql.includes('RETURNING consumed_at')) return { rows: [{ consumedAt: now }] };
    return { rowCount: 1 };
  });
  connect.mockReset().mockResolvedValue({ query: txQuery, release });
  release.mockReset();
  sendMail.mockReset().mockResolvedValue({ accepted: [user.email] });
  hashPassword.mockClear();
  logs.length = 0;
  for (const limits of [forgotPasswordLimits, resetOtpLimits, resetPasswordLimits]) {
    await limits.ip.resetKey('127.0.0.1');
    await limits.email?.resetKey(user.email);
    await limits.email?.resetKey(otherEmail);
  }
});

it('normalizes email and sends only after the digest is committed, with the same 202 for unknown email', async () => {
  const completed = await forgot('  RECOVER@EXAMPLE.TEST  ').expect(202);
  const unknown = await forgot(otherEmail).expect(202);
  expect(completed.body).toEqual(accepted);
  expect(unknown.body).toEqual(completed.body);
  expect(completed.headers['cache-control']).toBe('no-store');
  expect(completed.headers['set-cookie']).toBeUndefined();
  expect(poolQuery.mock.calls[0][1]).toEqual([user.email]);
  expect(sendMail).toHaveBeenCalledOnce();
  const [mail] = sendMail.mock.calls[0];
  const issued = /\b[0-9]{6}\b/.exec(mail.text)[0];
  const insert = txCall('INSERT INTO public.password_reset_challenges');
  const [id, userId, email, stored, createdAt, expiresAt] = insert[1];
  expect([userId, email, stored, createdAt, expiresAt]).toEqual([
    user.id, user.email, digest(issued, 'password_reset', user.id, id), now, new Date(now.getTime() + 600_000),
  ]);
  expect(mail.from).toEqual({ name: 'WolfSense', address: 'mail@example.test' });
  expect(mail.to.address).toBe(user.email);
  expect(txQuery.mock.calls.indexOf(txCall('SET invalidated_at'))).toBeLessThan(txQuery.mock.calls.indexOf(insert));
  expect(txQuery.mock.lastCall).toEqual(['COMMIT']);
  expect(release.mock.invocationCallOrder[0]).toBeLessThan(sendMail.mock.invocationCallOrder[0]);
  for (const value of [issued, stored, mail.text, user.email, env.OTP_HMAC_SECRET]) {
    expect(completed.text + unknown.text + logs.join('')).not.toContain(value);
  }
});

it.each([[1, 5], [5, 65]])('hides cooldown and account quota behind the same 202', async (count, ageSeconds) => {
  recent = Array.from({ length: count }, () => ({ createdAt: new Date(now - ageSeconds * 1_000) }));
  const response = await forgot().expect(202);
  expect(response.body).toEqual(accepted);
  expect(response.headers['retry-after']).toBeUndefined();
  expect(txCall('ORDER BY created_at')[1]).toEqual([user.id, new Date(now - 3_600_000), 5]);
  expect(txCall('INSERT')).toBeUndefined();
  expect(sendMail).not.toHaveBeenCalled();
});

it('returns uniform 503 before any lookup when email service is globally unavailable', async () => {
  const host = env.SMTP_HOST;
  env.SMTP_HOST = undefined;
  try {
    for (const email of [user.email, otherEmail]) {
      expectError(await forgot(email).expect(503), 'PASSWORD_RECOVERY_UNAVAILABLE');
    }
    expect(poolQuery).not.toHaveBeenCalled();
  } finally {
    env.SMTP_HOST = host;
  }
});

it('returns the generic recovery response while configured delivery is still pending', async () => {
  const delivery = Promise.withResolvers();
  sendMail.mockReturnValueOnce(delivery.promise);
  try {
    const [known, unknown] = await Promise.all([forgot().expect(202), forgot(otherEmail).expect(202)]);
    expect(known.body).toEqual(unknown.body);
    expect(sendMail).toHaveBeenCalledOnce();
  } finally {
    delivery.resolve({ accepted: [user.email] });
    await drainPasswordResetDeliveries();
  }
});

it.each([false, true])('hides a mail failure and scopes cleanup to its issued challenge', async (cleanupFails) => {
  sendMail.mockRejectedValueOnce(new Error('private SMTP error'));
  if (cleanupFails) poolQuery.mockResolvedValueOnce({ rows: [{ id: user.id }] })
    .mockRejectedValueOnce(new Error('private cleanup error'));
  const response = await forgot().expect(202);
  expect(response.body).toEqual(accepted);
  const id = txCall('INSERT INTO public.password_reset_challenges')[1][0];
  expect(poolQuery.mock.lastCall).toEqual([
    expect.stringContaining('WHERE user_id = $1 AND id = $2 AND consumed_at IS NULL AND invalidated_at IS NULL'),
    [user.id, id],
  ]);
  const event = cleanupFails ? 'password_reset_delivery_cleanup_failed' : 'password_reset_otp_delivery_failed';
  expect(logs.map(JSON.parse)).toContainEqual(expect.objectContaining({
    event, requestId: response.headers['x-request-id'],
  }));
  expect(logs.join('')).not.toMatch(/private SMTP|private cleanup/);
});

it.each([
  ['forgot-password', { email: 'bad-email' }],
  ['forgot-password', { email: user.email, userId: user.id }],
  ['verify-reset-otp', { email: user.email, otp: 48719 }],
  ['verify-reset-otp', { email: user.email, otp: '04871' }],
  ['verify-reset-otp', { email: user.email, otp, resetToken: reset.token }],
  ['reset-password', { newPassword: 'short7!' }],
  ['reset-password', { newPassword, confirmPassword: newPassword }],
])('validates %s fields and CSRF before recovery processing', async (action, body) => {
  expectError(await post(action, false).send(body).expect(403), 'CSRF_HEADER_REQUIRED');
  const response = await post(action).send(body).expect(400);
  expectError(response, 'VALIDATION_ERROR');
  expect(poolQuery).not.toHaveBeenCalled();
  expect(response.text + logs.join('')).not.toMatch(/048719|short7!|new passphrase|bad-email/);
});

it('exchanges a leading-zero OTP for a digest-only, narrowly scoped cookie after commit', async () => {
  const response = await verify(otp, ' RECOVER@EXAMPLE.TEST ').expect(200);
  expect(response.body).toMatchObject({
    success: true, message: 'Code verified. You can now reset your password.', data: { expiresIn: expect.any(Number) },
  });
  const [cookie] = response.headers['set-cookie'];
  expect(response.headers['set-cookie']).toHaveLength(1);
  const token = /^passwordResetToken=([A-Za-z0-9_-]{43});/.exec(cookie)[1];
  const expiresIn = response.body.data.expiresIn;
  expect(expiresIn).toBeGreaterThan(0);
  expect(expiresIn).toBeLessThanOrEqual(600);
  expect(cookie).toContain(`Max-Age=${expiresIn}`);
  expect(cookie).toContain(`Path=${resetPath}`);
  expect(cookie).toContain('HttpOnly; Secure; SameSite=Lax');
  expect(cookie).not.toContain('Domain=');
  expect(txCall('SET reset_token_hash')[1]).toEqual([
    challengeId, createHash('sha256').update(token).digest('hex'), now, new Date(now.getTime() + 600_000),
  ]);
  expect(txQuery.mock.lastCall).toEqual(['COMMIT']);
  expect(txCall('auth_sessions')).toBeUndefined();
  expect(response.text + logs.join('')).not.toContain(token);
});

it.each([0, 4])('persists an incorrect OTP attempt and invalidates at five from count %s', async (attempts) => {
  pending.attempts = attempts;
  expectError(await verify('999999').expect(400), 'INVALID_RESET_OTP');
  expect(txCall('attempts = attempts + 1')[1]).toEqual([challengeId, attempts === 4]);
  expect(txQuery.mock.lastCall).toEqual(['COMMIT']);
  expect(txCall('SET reset_token_hash')).toBeUndefined();
});

it.each(['unknown', 'expired', 'consumed or verified', 'changed account email', 'account limit', 'different purpose', 'wrong owner'])(
  'uses the same generic OTP rejection for %s', async (kind) => {
    let email = user.email;
    if (kind === 'unknown') email = otherEmail;
    if (kind === 'expired') pending.expiresAt = now;
    if (kind === 'consumed or verified') pending = null;
    if (kind === 'changed account email') current.email = otherEmail;
    if (kind === 'account limit') failures = 10;
    if (kind === 'different purpose') pending.otpHash = digest(otp, 'email_verification');
    if (kind === 'wrong owner') pending.otpHash = digest(otp, 'password_reset', challengeId);
    const response = await verify(otp, email).expect(400);
    expectError(response, 'INVALID_RESET_OTP');
    expect(response.headers['set-cookie']).toBeUndefined();
    expect(txCall('SET reset_token_hash')).toBeUndefined();
  },
);

it('issues no cookie when credential persistence fails', async () => {
  failureAt = 'SET reset_token_hash';
  const response = await verify().expect(500);
  expectError(response, 'INTERNAL_SERVER_ERROR');
  expect(response.headers['set-cookie']).toBeUndefined();
  expect(txQuery.mock.lastCall).toEqual(['ROLLBACK']);
});

it.each([undefined, 'not-a-reset-token', 'A'.repeat(42) + 'B', createRefreshToken().token, reset.token])(
  'rejects missing, malformed, wrong-purpose, expired or consumed credentials before Argon2id', async (token) => {
    allowCredential = false;
    expectError(await submit(token).expect(401), 'INVALID_RESET_CREDENTIAL');
    expect(connect).not.toHaveBeenCalled();
    expect(hashPassword).not.toHaveBeenCalled();
  },
);

it('rechecks a credential that became stale while hashing and rolls back', async () => {
  staleCredential = true;
  expectError(await submit(reset.token).expect(401), 'INVALID_RESET_CREDENTIAL');
  expect(hashPassword).toHaveBeenCalledExactlyOnceWith(newPassword);
  expect(hashPassword.mock.invocationCallOrder[0]).toBeLessThan(connect.mock.invocationCallOrder[0]);
  expect(txCall('SET password_hash')).toBeUndefined();
  expect(txQuery.mock.lastCall).toEqual(['ROLLBACK']);
});

it.each([true, false])('commits password update and revocation before notification with accepted=%s', async (notified) => {
  if (!notified) sendMail.mockRejectedValueOnce(new Error('private notification failure'));
  const response = await submit(reset.token).expect(200);
  expect(response.body).toEqual({ success: true, message: 'Password reset successfully. Sign in with your new password.' });
  const cookies = response.headers['set-cookie'];
  expect(cookies).toHaveLength(3);
  for (const [index, [name, path]] of [['passwordResetToken', resetPath], ['accessToken', '/api/v1'], ['refreshToken', '/api/v1/auth']].entries()) {
    expect(cookies[index]).toBe(`${name}=; Path=${path}; Expires=Thu, 01 Jan 1970 00:00:00 GMT; HttpOnly; Secure; SameSite=Lax`);
  }
  const [sql, [id, passwordHash]] = txCall('SET password_hash');
  expect(id).toBe(user.id);
  expect(sql).not.toContain('email_verified_at');
  expect(await verifyPassword(passwordHash, newPassword)).toBe(true);
  expect(await verifyPassword(passwordHash, newPassword.trim())).toBe(false);
  expect(txCall('SET consumed_at')[1]).toEqual([challengeId]);
  expect(txCall('UPDATE public.email_verification_challenges')[1]).toEqual([user.id, now]);
  expect(txCall('UPDATE public.auth_sessions')[1]).toEqual([user.id]);
  expect(txCall('INSERT INTO public.auth_sessions')).toBeUndefined();
  expect(txQuery.mock.lastCall).toEqual(['COMMIT']);
  expect(release.mock.invocationCallOrder[0]).toBeLessThan(sendMail.mock.invocationCallOrder[0]);
  const [mail] = sendMail.mock.calls[0];
  expect(mail.from).toEqual({ name: 'WolfSense', address: 'mail@example.test' });
  expect(mail.to.address).toBe(user.email);
  expect(mail.subject).toContain('password changed');
  expect(mail.text + mail.html).not.toContain(newPassword);
  for (const value of [passwordHash, newPassword, reset.token, reset.hash, 'private notification failure']) {
    expect(response.text + logs.join('')).not.toContain(value);
  }
  if (!notified) expect(logs.map(JSON.parse)).toContainEqual(expect.objectContaining({
    event: 'password_changed_notification_failed', requestId: response.headers['x-request-id'],
  }));
});

it('rolls back and sends no notification or cookies if session revocation fails', async () => {
  failureAt = 'UPDATE public.auth_sessions';
  const response = await submit(reset.token).expect(500);
  expectError(response, 'INTERNAL_SERVER_ERROR');
  expect(txCall('SET password_hash')).toBeDefined();
  expect(txCall('SET consumed_at')).toBeDefined();
  expect(txQuery.mock.lastCall).toEqual(['ROLLBACK']);
  expect(release).toHaveBeenCalledExactlyOnceWith(false);
  expect(sendMail).not.toHaveBeenCalled();
  expect(response.headers['set-cookie']).toBeUndefined();
});

it('throttles normalized email inputs for both unknown and existing accounts', async () => {
  recent = [{ createdAt: now }];
  for (const email of [user.email, otherEmail]) {
    await Promise.all(Array.from({ length: 10 }, () => forgot(email).expect(202)));
    // Reset only the direct-IP bucket so the email bucket alone makes this decision.
    await forgotPasswordLimits.ip.resetKey('127.0.0.1');
    const blocked = await forgot(` ${email.toUpperCase()} `).expect(429);
    expectError(blocked, 'RATE_LIMITED');
    expect(Number(blocked.headers['retry-after'])).toBeGreaterThan(0);
    await forgotPasswordLimits.ip.resetKey('127.0.0.1');
  }
  expect(sendMail).not.toHaveBeenCalled();
});
