// Run explicitly against a fresh, migrated disposable wolfsense_reset_test database.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import nodemailer from 'nodemailer';
import request from 'supertest';
import { env } from '../src/config/env.js';
import { closeDatabasePool, getPool } from '../src/db/index.js';
import { hashOtp } from '../src/utils/otp.js';
import { verifyPassword } from '../src/utils/password.js';
import { verifyAccessToken } from '../src/utils/token.js';

const target = new URL(env.DATABASE_URL);
assert.ok(env.NODE_ENV === 'test' && target.hostname === '127.0.0.1' &&
  target.pathname === '/wolfsense_reset_test' && target.port && !target.search &&
  target.port === process.env.WOLFSENSE_RESET_TEST_PORT && env.SMTP_HOST === 'smtp.example.test',
'Use the explicitly identified disposable database and fake SMTP settings.');

const db = getPool();
const mail = [];
let rejectNotification = false;
let pauseOtpDelivery;
const createTransport = nodemailer.createTransport;
nodemailer.createTransport = () => ({
  async sendMail(message) {
    mail.push({ to: message.to.address, subject: message.subject, code: /\b[0-9]{6}\b/.exec(message.text)?.[0] });
    if (rejectNotification && message.subject.includes('password changed')) throw new Error('Fake SMTP failure');
    if (pauseOtpDelivery && message.subject === 'Reset your WolfSense password') {
      const pause = pauseOtpDelivery;
      pauseOtpDelivery = undefined;
      pause.started.resolve();
      await pause.finish.promise;
      throw new Error('Fake late SMTP failure');
    }
    return { accepted: [message.to.address] };
  },
});

const { default: app } = await import('../src/app.js');
const { drainPasswordResetDeliveries } = await import('../src/services/password-reset.service.js');
const oldPassword = 'disposable original password';
const newPassword = '  disposable replacement 🐺 password  ';
const api = '/api/v1';
const forgotBody = { success: true, message: 'If an account exists for this email, a password reset code will be sent.' };

function post(action, body, cookie) {
  const call = request(app).post(`${api}/auth/${action}`).set('X-CSRF-Protection', '1');
  if (body) call.send(body);
  return cookie ? call.set('Cookie', cookie) : call;
}

const login = (email, password = oldPassword) => post('login', { email, password });
const forgot = (email) => post('forgot-password', { email });
const exchange = (email, otp) => post('verify-reset-otp', { email, otp });
const reset = (token) => post('reset-password', { newPassword }, token);
const me = (cookies) => request(app).get(`${api}/auth/me`).set('Cookie', cookies);
const cookiePair = (response) => response.headers['set-cookie'].map((value) => value.split(';', 1)[0]).join('; ');
const codeFor = (email) => mail.findLast((message) => message.to === email && message.code).code;

async function account(name) {
  const email = `${name}@example.test`;
  const signup = await post('register', { email, password: oldPassword, fullName: 'Disposable User' }).expect(201);
  const cookies = cookiePair(await login(email).expect(200));
  return { ...signup.body.data.user, cookies };
}

async function recoveryToken(user) {
  await forgot(user.email).expect(202);
  return cookiePair(await exchange(user.email, codeFor(user.email)).expect(200));
}

async function resetRows(userId) {
  const { rows } = await db.query(
    `SELECT id, email, attempts, otp_hash AS "otpHash", otp_verified_at AS "verifiedAt",
            reset_token_hash AS "tokenHash", reset_token_expires_at AS "tokenExpiresAt",
            invalidated_at AS invalidated, consumed_at AS consumed
     FROM public.password_reset_challenges WHERE user_id = $1 ORDER BY created_at DESC`,
    [userId],
  );
  return rows;
}

async function userRow(id) {
  const { rows: [row] } = await db.query(
    `SELECT password_hash AS "passwordHash", email_verified_at AS "emailVerifiedAt", updated_at AS "updatedAt"
     FROM public.users WHERE id = $1`, [id],
  );
  return row;
}

async function liveSessions(userId) {
  const { rows: [row] } = await db.query(
    'SELECT count(*)::integer AS count FROM public.auth_sessions WHERE user_id = $1 AND revoked_at IS NULL', [userId],
  );
  return row.count;
}

async function ageSends(userId) {
  await db.query(
    "UPDATE public.password_reset_challenges SET created_at = created_at - interval '61 seconds' WHERE user_id = $1",
    [userId],
  );
}

async function waitForLock(fragment, count = 1) {
  for (let attempt = 0; attempt < 85; attempt += 1) {
    const { rows: [row] } = await db.query(
      `SELECT count(*)::integer AS count FROM pg_stat_activity
       WHERE datname = current_database() AND wait_event_type = 'Lock' AND query LIKE $1`,
      [`%${fragment}%`],
    );
    if (row.count >= count) return;
    await delay(20);
  }
  assert.fail('Expected requests did not reach the PostgreSQL lock.');
}

async function raceWithLock(lock, steps) {
  const guard = await db.connect();
  const pending = [];
  try {
    await guard.query('BEGIN');
    await guard.query(...lock);
    for (const [call, fragment, count] of steps) {
      pending.push(call.then((response) => response));
      await waitForLock(fragment, count);
    }
  } finally {
    try {
      await guard.query('ROLLBACK');
    } finally {
      guard.release();
    }
    await Promise.allSettled(pending);
  }
  return Promise.all(pending);
}

async function raceAtWrite(table, action, steps) {
  // These fixed identifiers are local to the disposable cluster. The trigger
  // pauses the first writer after it has acquired the account row lock.
  await db.query(`CREATE FUNCTION public.test_pause_password_race() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN PERFORM pg_advisory_xact_lock(97204010); RETURN NEW; END; $$`);
  await db.query(`CREATE TRIGGER test_pause_password_race BEFORE ${action} ON ${table}
    FOR EACH ROW EXECUTE FUNCTION public.test_pause_password_race()`);
  try {
    return await raceWithLock(['SELECT pg_advisory_xact_lock(97204010)'], steps);
  } finally {
    await db.query(`DROP TRIGGER test_pause_password_race ON ${table}`);
    await db.query('DROP FUNCTION public.test_pause_password_race()');
  }
}

const userLock = 'FROM public.users WHERE id = $1 FOR NO KEY UPDATE';
const lockUser = (id) => [`SELECT id ${userLock}`, [id]];

let stage = 'disposable database identity';
try {
  const { rows: [identity] } = await db.query(
    `SELECT current_database() AS name,
            to_regclass('public.password_reset_challenges') IS NOT NULL AS "hasChallenges"`,
  );
  assert.deepEqual(identity, { name: 'wolfsense_reset_test', hasChallenges: true });
  const { rows: [empty] } = await db.query('SELECT count(*)::integer AS count FROM public.users');
  assert.equal(empty.count, 0);
  await request(app).get(`${api}/health`).expect(200);
  await request(app).get(`${api}/ready`).expect(200);

  stage = 'registration, email verification and private recovery issuance';
  const user = await account('reset-primary');
  const independent = await account('reset-unrelated');
  const second = cookiePair(await login(user.email).expect(200));
  await post('send-verification-otp', {}, user.cookies).expect(200);
  const emailCode = codeFor(user.email);
  await exchange(user.email, emailCode).expect(400);
  await post('verify-email', { otp: emailCode }, user.cookies).expect(200);
  assert.equal((await me(user.cookies).expect(200)).body.data.user.isEmailVerified, true);
  const original = await userRow(user.id);

  const requests = await raceWithLock(lockUser(user.id), [
    [forgot(user.email), userLock, 1], [forgot(user.email), userLock, 2],
  ]);
  for (const response of requests) {
    assert.equal(response.status, 202);
    assert.deepEqual(response.body, forgotBody);
  }
  assert.deepEqual((await forgot('missing@example.test').expect(202)).body, forgotBody);
  const code = codeFor(user.email);
  const [issued] = await resetRows(user.id);
  assert.equal((await resetRows(user.id)).length, 1);
  assert.equal(issued.email, user.email);
  assert.equal(issued.otpHash, hashOtp({ otp: code, userId: user.id, challengeId: issued.id, purpose: 'password_reset' }));
  assert.notEqual(issued.otpHash, code);
  await me(user.cookies).expect(200);
  const exchanged = await raceWithLock(lockUser(user.id), [
    [exchange(user.email, code), userLock, 1], [exchange(user.email, code), userLock, 2],
  ]);
  assert.deepEqual(exchanged.map(({ status }) => status).sort(), [200, 400]);
  const initialToken = cookiePair(exchanged.find(({ status }) => status === 200));
  const initialValue = initialToken.split('=')[1];
  const [verified] = await resetRows(user.id);
  assert.equal(verified.tokenHash, createHash('sha256').update(initialValue).digest('hex'));
  assert.equal(Buffer.from(initialValue, 'base64url').length, 32);
  await assert.rejects(db.query(`INSERT INTO public.password_reset_challenges (user_id, email, otp_hash, expires_at)
    VALUES ($1, $2, $3, clock_timestamp() + interval '10 minutes')`,
  [user.id, user.email, issued.otpHash]), { code: '23505' });
  await assert.rejects(db.query(`INSERT INTO public.password_reset_challenges
    (user_id, email, otp_hash, expires_at, otp_verified_at, reset_token_hash, reset_token_expires_at)
    VALUES ($1, $2, $3, clock_timestamp() + interval '10 minutes', clock_timestamp(),
            $4, clock_timestamp() + interval '10 minutes')`,
  [independent.id, independent.email, issued.otpHash, verified.tokenHash]), { code: '23505' });
  await assert.rejects(db.query(`INSERT INTO public.password_reset_challenges
    (user_id, email, otp_hash, expires_at, otp_verified_at)
    VALUES ($1, $2, $3, clock_timestamp() + interval '10 minutes', clock_timestamp())`,
  [independent.id, independent.email, issued.otpHash]), { code: '23514' });
  await post('refresh', {}, `refreshToken=${initialValue}`).expect(401);
  await me(`accessToken=${initialValue}`).expect(401);
  await reset(user.cookies.split('; ')[1].replace('refreshToken=', 'passwordResetToken=')).expect(401);
  console.log('Live concurrent sends created one challenge. Concurrent OTP exchange issued one digest-only, restricted credential.');

  stage = 'resend, expiration and one successful reset under contention';
  await ageSends(user.id);
  await forgot(user.email).expect(202);
  await reset(initialToken).expect(401);
  const nextCode = codeFor(user.email);
  assert.notEqual(nextCode, code);
  await exchange(user.email, code).expect(400);
  const [newChallenge, replaced] = await resetRows(user.id);
  assert.ok(replaced.invalidated);
  assert.equal(newChallenge.attempts, 1);
  await db.query("UPDATE public.password_reset_challenges SET expires_at = clock_timestamp() - interval '1 second' WHERE id = $1",
    [newChallenge.id]);
  await exchange(user.email, nextCode).expect(400);
  await ageSends(user.id);
  const expiredToken = await recoveryToken(user);
  const [expired] = await resetRows(user.id);
  await db.query(`UPDATE public.password_reset_challenges
    SET otp_verified_at = otp_verified_at - interval '11 minutes',
        reset_token_expires_at = clock_timestamp() - interval '1 second' WHERE id = $1`, [expired.id]);
  await reset(expiredToken).expect(401);
  await ageSends(user.id);
  const activeToken = await recoveryToken(user);
  rejectNotification = true;
  const resets = await raceWithLock(lockUser(user.id), [
    [reset(activeToken), userLock, 1], [reset(activeToken), userLock, 2],
  ]);
  rejectNotification = false;
  assert.deepEqual(resets.map(({ status }) => status).sort(), [200, 401]);
  assert.ok((await resetRows(user.id))[0].consumed);
  const changed = await userRow(user.id);
  assert.equal(changed.emailVerifiedAt.getTime(), original.emailVerifiedAt.getTime());
  assert.equal(await verifyPassword(changed.passwordHash, newPassword), true);
  assert.equal(await verifyPassword(changed.passwordHash, oldPassword), false);
  assert.equal(await liveSessions(user.id), 0);
  for (const cookies of [user.cookies, second]) {
    await me(cookies).expect(401);
    await post('refresh', {}, cookies).expect(401);
  }
  await login(user.email).expect(401);
  await login(user.email, newPassword).expect(200);
  await me(independent.cookies).expect(200);
  console.log('Live resend and expiry rejected stale credentials. One reset succeeded, revoked both sessions, and preserved verification and other accounts.');

  stage = 'persistent issuance and incorrect-attempt quota';
  const limited = await account('reset-quota');
  const startMails = mail.length;
  for (let send = 1; send <= 5; send += 1) {
    await forgot(limited.email).expect(202);
    const correct = codeFor(limited.email);
    if (send <= 2) {
      const wrong = correct === '000000' ? '999999' : '000000';
      for (let attempt = 1; attempt <= 5; attempt += 1) {
        await exchange(limited.email, wrong).expect(400);
      }
    }
    if (send === 3) await exchange(limited.email, correct).expect(400);
    await ageSends(limited.id);
  }
  assert.deepEqual((await forgot(limited.email).expect(202)).body, forgotBody);
  assert.equal(mail.length - startMails, 5);
  const attempts = await resetRows(limited.id);
  assert.equal(attempts.filter((row) => row.attempts === 5 && row.invalidated).length, 2);
  await me(limited.cookies).expect(200);
  console.log('Live resend quotas and failed attempts persisted across challenges and ordinary sessions stayed active.');

  stage = 'late SMTP failure with a newer recovery credential';
  const delayed = await account('reset-mail-delay');
  const delivery = { started: Promise.withResolvers(), finish: Promise.withResolvers() };
  pauseOtpDelivery = delivery;
  const pendingSend = forgot(delayed.email).then((response) => response);
  let newerToken;
  try {
    assert.equal(await Promise.race([delivery.started.promise.then(() => true), pendingSend.then(() => false)]), true);
    assert.deepEqual((await pendingSend).body, forgotBody);
    await ageSends(delayed.id);
    newerToken = await recoveryToken(delayed);
  } finally {
    delivery.finish.resolve();
    await drainPasswordResetDeliveries();
    const result = await pendingSend;
    assert.equal(result.status, 202);
    assert.deepEqual(result.body, forgotBody);
  }
  const [newer, older] = await resetRows(delayed.id);
  assert.equal(newer.invalidated, null);
  assert.ok(older.invalidated);
  await reset(newerToken).expect(200);
  console.log('Live late SMTP failure kept the public response uniform and preserved the newer reset credential.');

  stage = 'password reset wins versus old password login';
  const resetFirst = await account('reset-first');
  const resetFirstToken = await recoveryToken(resetFirst);
  const [firstReset, staleLogin] = await raceAtWrite('public.users', 'UPDATE OF password_hash', [
    [reset(resetFirstToken), 'UPDATE public.users SET password_hash', 1],
    [login(resetFirst.email), userLock, 1],
  ]);
  assert.equal(firstReset.status, 200);
  assert.equal(staleLogin.status, 401);
  assert.equal(staleLogin.body.code, 'INVALID_CREDENTIALS');
  assert.equal(staleLogin.headers['set-cookie'], undefined);
  assert.equal(await liveSessions(resetFirst.id), 0);
  console.log('Live reset-first race rejected a login that had read and verified the old hash.');

  stage = 'old password login wins the lock before reset';
  const loginFirst = await account('login-first');
  const loginFirstToken = await recoveryToken(loginFirst);
  const [firstLogin, nextReset] = await raceAtWrite('public.auth_sessions', 'INSERT', [
    [login(loginFirst.email), 'INSERT INTO public.auth_sessions', 1],
    [reset(loginFirstToken), userLock, 1],
  ]);
  assert.equal(firstLogin.status, 200);
  assert.equal(nextReset.status, 200);
  assert.equal(await liveSessions(loginFirst.id), 0);
  await me(cookiePair(firstLogin)).expect(401);
  console.log('Live login-first race revoked the session inserted just before the password reset.');

  stage = 'refresh and reset contend on the same session row';
  const refreshRace = await account('reset-refresh');
  const refreshRaceToken = await recoveryToken(refreshRace);
  const access = /^accessToken=([^;]+)/.exec(refreshRace.cookies)[1];
  const { sessionId } = verifyAccessToken(access);
  const [refreshResponse, resetResponse] = await raceWithLock(
    ['SELECT id FROM public.auth_sessions WHERE id = $1 FOR UPDATE', [sessionId]],
    [
      [post('refresh', {}, refreshRace.cookies), 'FOR UPDATE OF s', 1],
      [reset(refreshRaceToken), 'WHERE user_id = $1 AND revoked_at IS NULL', 1],
    ],
  );
  assert.equal(resetResponse.status, 200);
  assert.ok([200, 401].includes(refreshResponse.status));
  assert.equal(await liveSessions(refreshRace.id), 0);
  if (refreshResponse.status === 200) {
    const replacements = cookiePair(refreshResponse);
    await me(replacements).expect(401);
    await post('refresh', {}, replacements).expect(401);
  }
  console.log('Live refresh/reset contention left the session revoked and replacement cookies unusable.');

  stage = 'transaction rollback during session revocation';
  const rollback = await account('reset-rollback');
  await post('send-verification-otp', {}, rollback.cookies).expect(200);
  const obsoleteEmailCode = codeFor(rollback.email);
  const rollbackToken = await recoveryToken(rollback);
  const unchanged = await userRow(rollback.id);
  await db.query(`CREATE FUNCTION public.test_fail_reset_revocation() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN RAISE EXCEPTION 'disposable revocation failure'; END; $$`);
  await db.query(`CREATE TRIGGER test_fail_reset_revocation BEFORE UPDATE OF revoked_at ON public.auth_sessions
    FOR EACH ROW EXECUTE FUNCTION public.test_fail_reset_revocation()`);
  try {
    const failed = await reset(rollbackToken).expect(500);
    assert.equal(failed.headers['set-cookie'], undefined);
    assert.deepEqual(await userRow(rollback.id), unchanged);
    assert.equal((await resetRows(rollback.id))[0].consumed, null);
    assert.equal(await liveSessions(rollback.id), 1);
    const { rows: [verification] } = await db.query(
      'SELECT invalidated_at FROM public.email_verification_challenges WHERE user_id = $1', [rollback.id],
    );
    assert.equal(verification.invalidated_at, null);
    await me(rollback.cookies).expect(200);
  } finally {
    await db.query('DROP TRIGGER test_fail_reset_revocation ON public.auth_sessions');
    await db.query('DROP FUNCTION public.test_fail_reset_revocation()');
  }
  await reset(rollbackToken).expect(200);
  assert.equal((await login(rollback.email, newPassword).expect(200)).body.data.user.isEmailVerified, false);
  const retrySession = cookiePair(await login(rollback.email, newPassword).expect(200));
  await post('verify-email', { otp: obsoleteEmailCode }, retrySession).expect(400);
  await post('logout', {}, retrySession).expect(200);
  await request(app).get(`${api}/health`).expect(200);
  await request(app).get(`${api}/ready`).expect(200);
  console.log('Live injected revocation failure rolled back password, challenge consumption and invalidations. Retry and session regression passed.');
} catch {
  console.error(`Live password reset verification failed at ${stage}.`);
  process.exitCode = 1;
} finally {
  nodemailer.createTransport = createTransport;
  await closeDatabasePool();
}
