// Run explicitly after migrating a fresh disposable PostgreSQL database named wolfsense_otp_test.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import nodemailer from 'nodemailer';
import request from 'supertest';
import { env } from '../src/config/env.js';
import { closeDatabasePool, getPool } from '../src/db/index.js';
import { hashOtp } from '../src/utils/otp.js';

const target = new URL(env.DATABASE_URL);
assert.ok(
  env.NODE_ENV === 'test' && target.hostname === '127.0.0.1' &&
  target.pathname === '/wolfsense_otp_test' && target.port && !target.search &&
  target.port === process.env.WOLFSENSE_OTP_TEST_PORT && env.SMTP_HOST === 'smtp.example.test',
  'Email verification requires the explicitly identified disposable database and fake mail settings.',
);

const db = getPool();
const delivered = [];
let pauseNextDelivery;
const originalTransport = nodemailer.createTransport;
nodemailer.createTransport = () => ({
  async sendMail(mail) {
    delivered.push({ to: mail.to.address, otp: /\b[0-9]{6}\b/.exec(mail.text)[0] });
    const pause = pauseNextDelivery;
    pauseNextDelivery = undefined;
    if (pause) {
      pause.started.resolve();
      await pause.finish.promise;
      throw new Error('Simulated late SMTP failure');
    }
    return { accepted: [mail.to.address] };
  },
});

const { default: app } = await import('../src/app.js');
const api = '/api/v1';
const password = 'disposable account passphrase';

function post(action, cookies) {
  const call = request(app).post(`${api}/auth/${action}`).set('X-CSRF-Protection', '1');
  return cookies ? call.set('Cookie', cookies) : call;
}

function cookiePair(response) {
  return response.headers['set-cookie'].map((cookie) => cookie.split(';', 1)[0]).join('; ');
}

function send(cookies) {
  return post('send-verification-otp', cookies);
}

function verify(cookies, otp) {
  return post('verify-email', cookies).send({ otp });
}

function me(cookies) {
  return request(app).get(`${api}/auth/me`).set('Cookie', cookies);
}

async function account(label) {
  const email = `${label}@example.test`;
  const registered = await post('register').send({ email, password, fullName: 'Disposable User' }).expect(201);
  const cookies = cookiePair(await post('login').send({ email, password }).expect(200));
  return { ...registered.body.data.user, cookies };
}

async function challengeRows(userId) {
  const { rows } = await db.query(
    `SELECT id, email, otp_hash AS digest, attempts, expires_at AS expiry,
            consumed_at AS consumed, invalidated_at AS invalidated
     FROM public.email_verification_challenges WHERE user_id = $1 ORDER BY created_at DESC`,
    [userId],
  );
  return rows;
}

async function ageSendRows(userId, seconds = 61) {
  await db.query(
    'UPDATE public.email_verification_challenges SET created_at = created_at - make_interval(secs => $2) WHERE user_id = $1',
    [userId, seconds],
  );
}

async function waitForUserLocks(count) {
  for (let attempt = 0; attempt < 65; attempt += 1) {
    const { rows: [waiting] } = await db.query(
      `SELECT count(*)::integer AS count FROM pg_stat_activity
       WHERE datname = current_database() AND wait_event_type = 'Lock' AND query LIKE $1`,
      ['%FROM public.users WHERE id = $1 FOR NO KEY UPDATE%'],
    );
    if (waiting.count >= count) return;
    await delay(20);
  }
  assert.fail('Expected both HTTP requests to contend on the PostgreSQL user row.');
}

async function race(userId, ...calls) {
  const guard = await db.connect();
  const pending = [];
  try {
    await guard.query('BEGIN');
    await guard.query('SELECT id FROM public.users WHERE id = $1 FOR NO KEY UPDATE', [userId]);
    for (const call of calls) {
      pending.push(call.then((response) => response));
      await waitForUserLocks(pending.length);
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

function wrongCode(otp) {
  return otp === '000000' ? '999999' : '000000';
}

async function withPausedDelivery(cookies, work) {
  const delivery = { started: Promise.withResolvers(), finish: Promise.withResolvers() };
  pauseNextDelivery = delivery;
  const pending = send(cookies).then((response) => response);
  try {
    const started = await Promise.race([delivery.started.promise.then(() => true), pending.then(() => false)]);
    assert.equal(started, true);
    await work();
  } finally {
    delivery.finish.resolve();
    const response = await pending;
    assert.equal(response.status, 503);
    assert.equal(response.body.code, 'EMAIL_DELIVERY_FAILED');
  }
}

let stage = 'disposable database identity';
try {
  const { rows: [identity] } = await db.query(
    `SELECT current_database() AS name,
            to_regclass('public.email_verification_challenges') IS NOT NULL AS "hasChallenges"`,
  );
  assert.deepEqual(identity, { name: 'wolfsense_otp_test', hasChallenges: true });
  const { rows: [empty] } = await db.query('SELECT count(*)::integer AS count FROM public.users');
  assert.equal(empty.count, 0, 'Use a fresh disposable database.');

  stage = 'registration, login and concurrent issuance';
  await request(app).get(`${api}/health`).expect(200);
  await request(app).get(`${api}/ready`).expect(200);
  const primary = await account('verification-live');
  assert.equal((await me(primary.cookies).expect(200)).body.data.user.isEmailVerified, false);
  const sent = await race(primary.id, send(primary.cookies), send(primary.cookies));
  assert.deepEqual(sent.map(({ status }) => status).sort(), [200, 429]);
  const cooled = sent.find(({ status }) => status === 429);
  assert.equal(cooled.body.code, 'OTP_RESEND_COOLDOWN');
  assert.ok(Number(cooled.headers['retry-after']) > 0);
  assert.equal(delivered.length, 1);
  const firstCode = delivered.at(-1).otp;
  const [old] = await challengeRows(primary.id);
  assert.equal(old.email, primary.email);
  assert.equal(delivered.at(-1).to, primary.email);
  assert.equal(old.digest, hashOtp({
    otp: firstCode, userId: primary.id, challengeId: old.id, purpose: 'email_verification',
  }));
  assert.notEqual(old.digest, firstCode);
  await assert.rejects(db.query(
    `INSERT INTO public.email_verification_challenges (id, user_id, email, otp_hash, expires_at)
     VALUES ($1, $2, $3, $4, clock_timestamp())`,
    [randomUUID(), primary.id, primary.email, old.digest],
  ), { code: '23505' });
  console.log('Live concurrent send created one digest-only challenge and one email, with the cooldown and uniqueness enforced.');

  stage = 'expiry, resend, incorrect attempts and concurrent verification';
  await db.query(
    "UPDATE public.email_verification_challenges SET expires_at = clock_timestamp() - interval '1 second' WHERE id = $1",
    [old.id],
  );
  assert.equal((await verify(primary.cookies, firstCode).expect(400)).body.code, 'OTP_INVALID');
  await ageSendRows(primary.id);
  await send(primary.cookies).expect(200);
  const latestCode = delivered.at(-1).otp;
  assert.notEqual(latestCode, firstCode);
  const [fresh, invalidated] = await challengeRows(primary.id);
  assert.ok(invalidated.invalidated);
  assert.equal(invalidated.attempts, 0);
  await verify(primary.cookies, firstCode).expect(400);
  assert.equal((await challengeRows(primary.id))[0].attempts, 1);
  const submissions = await race(primary.id, verify(primary.cookies, latestCode), verify(primary.cookies, latestCode));
  assert.deepEqual(submissions.map(({ status }) => status), [200, 200]);
  assert.deepEqual(submissions.map(({ body }) => body.message).sort(),
    ['Email is already verified.', 'Email verified successfully.']);
  assert.ok(submissions.every(({ headers }) => headers['set-cookie'] === undefined));
  const [consumed] = await challengeRows(primary.id);
  const { rows: [verification] } = await db.query(
    'SELECT email_verified_at AS verified, updated_at AS updated FROM public.users WHERE id = $1', [primary.id],
  );
  assert.equal(consumed.id, fresh.id);
  assert.equal(consumed.consumed.getTime(), verification.verified.getTime());
  assert.equal(verification.updated.getTime(), verification.verified.getTime());
  assert.equal((await me(primary.cookies).expect(200)).body.data.user.isEmailVerified, true);
  const refreshed = cookiePair(await post('refresh', primary.cookies).expect(200));
  assert.equal((await me(refreshed).expect(200)).body.data.user.isEmailVerified, true);
  await post('logout', refreshed).expect(200);
  await me(refreshed).expect(401);
  console.log('Live expiry and resend rejection, persisted failures, one verification transition, current-user state, refresh and logout passed.');

  stage = 'quota across sessions and replacement challenges';
  const limited = await account('verification-quota');
  const other = cookiePair(await post('login').send({ email: limited.email, password }).expect(200));
  for (let issuance = 1; issuance <= 5; issuance += 1) {
    await send(issuance % 2 ? limited.cookies : other).expect(200);
    if (issuance <= 2) {
      const wrong = wrongCode(delivered.at(-1).otp);
      for (let attempt = 1; attempt <= 5; attempt += 1) {
        await verify(other, wrong).expect(attempt === 5 ? 429 : 400);
      }
    }
    if (issuance === 3) {
      const failure = await verify(other, delivered.at(-1).otp).expect(429);
      assert.equal(failure.body.code, 'OTP_VERIFICATION_LIMIT');
      assert.ok(Number(failure.headers['retry-after']) > 0);
    }
    await ageSendRows(limited.id);
  }
  const quota = await send(other).expect(429);
  assert.equal(quota.body.code, 'OTP_SEND_LIMIT');
  assert.ok(Number(quota.headers['retry-after']) > 0);
  assert.equal((await challengeRows(limited.id)).filter((row) => row.attempts === 5 && row.invalidated).length, 2);
  await ageSendRows(limited.id, 3601);
  await send(limited.cookies).expect(200);
  console.log('Live send and verification limits were shared across login sessions and replacement challenges. Rolling send capacity recovered.');

  stage = 'concurrent resend and verification in both arrival orders';
  for (const [index, verifyFirst] of [true, false].entries()) {
    const user = await account(`verification-race-${index}`);
    await send(user.cookies).expect(200);
    const code = delivered.at(-1).otp;
    await ageSendRows(user.id);
    const calls = [verify(user.cookies, code), send(user.cookies)];
    const responses = await race(user.id, ...(verifyFirst ? calls : [...calls].reverse()));
    const [checked, resend] = verifyFirst ? responses : [...responses].reverse();
    assert.equal(resend.status, 200);
    const rows = await challengeRows(user.id);
    if (checked.status === 200) {
      assert.equal(resend.body.data.alreadyVerified, true);
      assert.equal(rows.length, 1);
      assert.ok(rows[0].consumed);
    } else {
      assert.equal(checked.status, 400);
      assert.equal(checked.body.code, 'OTP_INVALID');
      assert.equal(rows.length, 2);
      assert.equal(rows[0].attempts, 1);
      assert.ok(rows[1].invalidated);
      assert.equal((await me(user.cookies).expect(200)).body.data.user.isEmailVerified, false);
    }
  }
  console.log('Live resend and verification shared the account lock and preserved consistent state in both arrival orders.');

  stage = 'late mail failure cannot invalidate replacement or consumed challenge';
  const delayed = await account('verification-delay');
  let replacementId;
  await withPausedDelivery(delayed.cookies, async () => {
    await ageSendRows(delayed.id);
    await send(delayed.cookies).expect(200);
    [{ id: replacementId }] = await challengeRows(delayed.id);
  });
  const [replacement, failed] = await challengeRows(delayed.id);
  assert.equal(replacement.id, replacementId);
  assert.equal(replacement.invalidated, null);
  assert.ok(failed.invalidated);

  const earlyUse = await account('verification-early-use');
  await withPausedDelivery(earlyUse.cookies, async () => {
    await verify(earlyUse.cookies, delivered.at(-1).otp).expect(200);
  });
  const [verifiedBeforeFailure] = await challengeRows(earlyUse.id);
  assert.ok(verifiedBeforeFailure.consumed);
  assert.equal(verifiedBeforeFailure.invalidated, null);
  assert.equal((await me(earlyUse.cookies).expect(200)).body.data.user.isEmailVerified, true);
  console.log('Live late fake SMTP failures preserved both the newer challenge and the independently consumed challenge.');

  stage = 'real transaction rollback on account update failure';
  const rollback = await account('verification-rollback');
  await send(rollback.cookies).expect(200);
  const rollbackCode = delivered.at(-1).otp;
  await db.query(`CREATE FUNCTION public.test_reject_verification() RETURNS trigger LANGUAGE plpgsql
    AS $$ BEGIN RAISE EXCEPTION 'disposable account update failure'; END; $$`);
  await db.query(`CREATE TRIGGER test_reject_verification BEFORE UPDATE OF email_verified_at
    ON public.users FOR EACH ROW EXECUTE FUNCTION public.test_reject_verification()`);
  try {
    assert.equal((await verify(rollback.cookies, rollbackCode).expect(500)).body.code, 'INTERNAL_SERVER_ERROR');
    assert.equal((await challengeRows(rollback.id))[0].consumed, null);
    assert.equal((await me(rollback.cookies).expect(200)).body.data.user.isEmailVerified, false);
  } finally {
    await db.query('DROP TRIGGER test_reject_verification ON public.users');
    await db.query('DROP FUNCTION public.test_reject_verification()');
  }
  await verify(rollback.cookies, rollbackCode).expect(200);
  await db.query('DELETE FROM public.users WHERE id = $1', [rollback.id]);
  assert.deepEqual(await challengeRows(rollback.id), []);
  await request(app).get(`${api}/health`).expect(200);
  await request(app).get(`${api}/ready`).expect(200);
  console.log('Live database failure rolled back OTP consumption, retry succeeded, and account deletion cascaded to the challenge.');
} catch {
  console.error(`Live email verification failed at ${stage}.`);
  process.exitCode = 1;
} finally {
  nodemailer.createTransport = originalTransport;
  await closeDatabasePool();
}
