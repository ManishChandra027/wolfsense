import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { beforeEach, expect, it, vi } from 'vitest';
import app from '../src/app.js';
import { passwordChangeLimits, profileLimits } from '../src/middleware/auth-rate-limit.middleware.js';
import { sendPasswordChangedEmail } from '../src/services/mail.service.js';
import { hashPassword, verifyPassword } from '../src/utils/password.js';
import { signAccessToken } from '../src/utils/token.js';

const { query, transaction, release, logs } = vi.hoisted(() => ({
  query: vi.fn(), transaction: vi.fn(), release: vi.fn(), logs: [],
}));
vi.mock('../src/config/env.js', () => ({ env: {
  NODE_ENV: 'test', LOG_LEVEL: 'info', ACCESS_TOKEN_SECRET: '28'.repeat(32), AUTH_TRUSTED_ORIGINS: ['https://app.example.test'],
} }));
vi.mock('../src/config/logger.js', async (original) => {
  const { createLogger } = await original();
  return { logger: createLogger('info', { write: (line) => logs.push(line) }) };
});
vi.mock('../src/db/index.js', () => ({
  getPool: () => ({ query, connect: async () => ({ query: transaction, release }) }), verifyDatabaseConnection: vi.fn(),
}));
vi.mock('../src/utils/password.js', () => ({ hashPassword: vi.fn(), verifyPassword: vi.fn() }));
vi.mock('../src/services/mail.service.js', async (original) => ({
  ...(await original()), sendPasswordChangedEmail: vi.fn(),
}));

const oldPassword = '  old fixture code 🐺  ';
const newPassword = '  new fixture code 🐺  ';
const oldHash = 'private-old-hash';
const nextHash = 'private-next-hash';
const base = '/api/v1/auth/';
const now = new Date();
let user, sessionId, active, locked, lockedHash, token;

function profile(body, cookie = token) {
  const call = request(app).patch(base + 'profile').set('X-CSRF-Protection', '1');
  if (cookie) call.set('Cookie', cookie);
  return call.send(body);
}

function change(body = { currentPassword: oldPassword, newPassword }) {
  return request(app).post(base + 'change-password').set({ 'X-CSRF-Protection': '1', Cookie: token }).send(body);
}

beforeEach(async () => {
  user = { id: randomUUID(), fullName: 'Original Name', email: 'owner@example.test', isEmailVerified: true };
  sessionId = randomUUID();
  token = 'accessToken=' + signAccessToken(user.id, sessionId);
  active = true;
  locked = true;
  lockedHash = oldHash;
  logs.length = 0;
  release.mockClear();
  query.mockReset().mockImplementation(async (sql, values) => {
    if (sql.includes('JOIN public.users')) return { rows: active && values[0] === sessionId && values[1] === user.id ? [user] : [] };
    if (sql.includes('SELECT password_hash')) return { rows: values[0] === user.id ? [{ passwordHash: oldHash }] : [] };
    throw new Error('Unexpected pool query');
  });
  transaction.mockReset().mockImplementation(async (sql, values) => {
    if (sql.includes('FROM public.users')) return { rows: [{ ...user, emailVerifiedAt: now, passwordHash: lockedHash }] };
    if (sql.includes('FROM public.auth_sessions')) return { rowCount: Number(locked) };
    if (sql === 'SELECT clock_timestamp() AS now') return { rows: [{ now }] };
    if (sql.includes('SET full_name')) {
      expect(values[0]).toBe(user.id);
      user = { ...user, fullName: values[1] };
      return { rows: [user] };
    }
    return {};
  });
  vi.mocked(verifyPassword).mockReset().mockResolvedValue(true);
  vi.mocked(hashPassword).mockReset().mockResolvedValue(nextHash);
  vi.mocked(sendPasswordChangedEmail).mockReset().mockResolvedValue(true);
  await Promise.all([['profile update', profileLimits], ['password change', passwordChangeLimits]].flatMap(([label, limits]) => [
    limits.process.resetKey(label), limits.ip.resetKey('127.0.0.1'),
  ]));
});

it('reads /me and updates only the authenticated name with Unicode trim and a public response', async () => {
  const me = await request(app).get(base + 'me').set('Cookie', token).expect(200);
  expect(me.body.data.user).toEqual(user);
  const response = await profile({ fullName: '  🐺 Wolfe  ' }).expect(200).expect('Cache-Control', 'no-store');
  expect(response.body).toEqual({ success: true, message: 'Profile updated successfully.', data: { user } });
  expect(user.fullName).toBe('🐺 Wolfe');
  expect(response.headers['set-cookie']).toBeUndefined();
  expect(transaction.mock.lastCall).toEqual(['COMMIT']);
  expect(transaction.mock.calls.some(([sql]) => sql.includes('UPDATE public.auth_sessions'))).toBe(false);
});

it('does not persist a profile update when session authorization is lost under the lock', async () => {
  locked = false;
  await profile({ fullName: 'Unsaved Name' }).expect(401);
  expect(transaction.mock.calls.some(([sql]) => sql.includes('SET full_name'))).toBe(false);
  expect(transaction.mock.lastCall).toEqual(['ROLLBACK']);
});

it.each([{}, { fullName: 'a' }, { fullName: '🐺'.repeat(81) }, { fullName: 'a\0b' },
  { fullName: 'Safe Name', isSuspended: false },
  { fullName: 'Safe Name', role: 'ADMIN' },
  { fullName: 'Safe Name', id: randomUUID() }, { fullName: 'Safe Name', email: 'other@example.test' },
  { fullName: 'Safe Name', isEmailVerified: false }, { fullName: 'Safe Name', password: 'private' },
])('denies invalid profile data and attempts to set protected fields (%#)', async (payload) => {
  const rejected = await profile(payload).expect(400);
  expect(rejected.body.code).toBe('VALIDATION_ERROR');
  expect(transaction).not.toHaveBeenCalled();
});

it('enforces session, email verification and CSRF before providing account writes', async () => {
  await profile({ fullName: 'Other Name' }, '').expect(401).expect('Cache-Control', 'no-store');
  await request(app).post(base + 'change-password').set('Cookie', token).send({ currentPassword: oldPassword, newPassword }).expect(403);
  user.isEmailVerified = false;
  expect((await profile({ fullName: 'Other Name' }).expect(403)).body.code).toBe('EMAIL_NOT_VERIFIED');
  expect((await change().expect(403)).body.code).toBe('EMAIL_NOT_VERIFIED');
  expect(verifyPassword).not.toHaveBeenCalled();
});

it.each([{ currentPassword: '', newPassword }, { currentPassword: oldPassword, newPassword: 'short' },
  { currentPassword: oldPassword, newPassword: oldPassword },
  { currentPassword: oldPassword, newPassword, userId: randomUUID() }])('rejects invalid password-change payload (%#)', async (payload) => {
  expect((await change(payload).expect(400)).body.code).toBe('VALIDATION_ERROR');
  expect(hashPassword).not.toHaveBeenCalled();
  expect(transaction).not.toHaveBeenCalled();
});

it('rejects incorrect current credentials without clearing cookies or doing a write', async () => {
  vi.mocked(verifyPassword).mockResolvedValue(false);
  const response = await change().expect(400);
  expect(response.body.code).toBe('INVALID_CURRENT_PASSWORD');
  expect(response.headers['set-cookie']).toBeUndefined();
  expect(hashPassword).not.toHaveBeenCalled();
  expect(transaction).not.toHaveBeenCalled();
});

it('updates credentials, invalidates challenges and revokes sessions before commit and clears all three cookies', async () => {
  const result = await change().expect(200).expect('Cache-Control', 'no-store');
  expect(result.body).toEqual({ success: true, message: 'Password changed successfully. Sign in with your new password.' });
  expect(result.headers['set-cookie']).toEqual([
    expect.stringMatching(/^accessToken=; Path=\/api\/v1;/),
    expect.stringMatching(/^refreshToken=; Path=\/api\/v1\/auth;/),
    expect.stringMatching(/^passwordResetToken=; Path=\/api\/v1\/auth\/reset-password;/),
  ]);
  expect(verifyPassword).toHaveBeenCalledWith(oldHash, oldPassword);
  expect(hashPassword).toHaveBeenCalledWith(newPassword);
  expect(hashPassword.mock.invocationCallOrder[0]).toBeLessThan(transaction.mock.invocationCallOrder[0]);
  expect(transaction.mock.calls).toEqual([
    ['BEGIN ISOLATION LEVEL READ COMMITTED'],
    [expect.stringContaining('FOR NO KEY UPDATE'), [user.id]],
    [expect.stringContaining('expires_at > clock_timestamp()'), [sessionId, user.id]],
    ['SELECT clock_timestamp() AS now'],
    [expect.stringContaining('SET password_hash'), [user.id, nextHash]],
    [expect.stringContaining('UPDATE public.password_reset_challenges'), [user.id]],
    [expect.stringContaining('UPDATE public.email_verification_challenges'), [user.id, now]],
    [expect.stringContaining('UPDATE public.auth_sessions'), [user.id]],
    ['COMMIT'],
  ]);
  expect(sendPasswordChangedEmail).toHaveBeenCalledWith(user.email);
  expect(sendPasswordChangedEmail.mock.invocationCallOrder[0]).toBeGreaterThan(transaction.mock.invocationCallOrder.at(-1));
});

it('rechecks expired or revoked sessions and an intervening credential change under lock', async () => {
  active = false;
  await change().expect(401);
  expect(transaction).not.toHaveBeenCalled();
  active = true;
  locked = false;
  expect((await change().expect(401)).body.code).toBe('SESSION_INVALID');
  locked = true;
  lockedHash = 'concurrently-replaced';
  expect((await change().expect(409)).body.code).toBe('PASSWORD_CHANGED');
  expect(transaction.mock.calls.some(([sql]) => sql.includes('SET password_hash'))).toBe(false);
  expect(transaction.mock.lastCall).toEqual(['ROLLBACK']);
});

it('rolls back failed persistence and masks private diagnostics', async () => {
  const implementation = transaction.getMockImplementation();
  transaction.mockImplementation(async (sql) => {
    if (sql === 'COMMIT') throw new Error('private persistence diagnostic');
    return implementation(sql);
  });
  const result = await change().expect(500);
  expect(result.headers['set-cookie']).toBeUndefined();
  expect(transaction.mock.lastCall).toEqual(['ROLLBACK']);
  expect(sendPasswordChangedEmail).not.toHaveBeenCalled();
  for (const sensitive of [oldPassword, newPassword, oldHash, nextHash, token, 'private persistence diagnostic']) {
    expect(JSON.stringify(result.body) + logs.join('')).not.toContain(sensitive);
  }
});

it('reports success when notification fails and logs only a safe event', async () => {
  vi.mocked(sendPasswordChangedEmail).mockRejectedValue(new Error('private SMTP failure'));
  await change().expect(200);
  await vi.waitFor(() => expect(logs.join('')).toContain('password_changed_notification_failed'));
  expect(logs.join('')).not.toContain('private SMTP failure');
  expect(logs.join('')).not.toContain(user.email);
});

it('uses separate account limits and preserves Retry-After and request IDs', async () => {
  vi.mocked(verifyPassword).mockResolvedValue(false);
  for (let index = 0; index < 5; index += 1) await change().expect(400);
  const limited = await change().expect(429).expect('Cache-Control', 'no-store');
  expect(Number(limited.headers['retry-after'])).toBeGreaterThan(0);
  expect(limited.headers['x-request-id']).toBeTruthy();
  expect(verifyPassword).toHaveBeenCalledTimes(5);
  await profile({ fullName: 'Still Available' }).expect(200);
});
