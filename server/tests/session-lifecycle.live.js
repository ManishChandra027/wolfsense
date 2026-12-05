// Run explicitly after migrating an isolated PostgreSQL database named wolfsense_session_test.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import request from 'supertest';
import app from '../src/app.js';
import { env } from '../src/config/env.js';
import { closeDatabasePool, getPool } from '../src/db/index.js';
import { createRefreshToken, hashRefreshToken, signAccessToken, verifyAccessToken } from '../src/utils/token.js';

const database = new URL(env.DATABASE_URL);
assert.ok(
  env.NODE_ENV === 'test' && database.hostname === '127.0.0.1' &&
  database.pathname === '/wolfsense_session_test' && database.port && !database.search &&
  database.port === process.env.WOLFSENSE_SESSION_TEST_PORT,
  'Session integration requires the explicitly identified disposable PostgreSQL database.',
);

const api = '/api/v1';
const credentials = { email: 'session-live@example.test', password: 'disposable session passphrase' };
const fullName = 'Session Test User';
const db = getPool();

function post(action, { access, refresh } = {}) {
  const cookies = [];
  if (access) cookies.push(`accessToken=${access}`);
  if (refresh) cookies.push(`refreshToken=${refresh}`);
  return request(app).post(`${api}/auth/${action}`)
    .set('X-CSRF-Protection', '1').set('Cookie', cookies.join('; '));
}

function me(access) {
  return request(app).get(`${api}/auth/me`).set('Cookie', `accessToken=${access}`);
}

function readCookies(response) {
  const cookies = response.headers['set-cookie'];
  return {
    access: /^accessToken=([^;]+)/.exec(cookies[0])[1],
    refresh: /^refreshToken=([^;]+)/.exec(cookies[1])[1],
  };
}

async function login() {
  const cookies = readCookies(await post('login').send(credentials).expect(200));
  return { ...cookies, ...verifyAccessToken(cookies.access) };
}

async function inspect(sessionId) {
  const { rows: [session] } = await db.query(
    `SELECT id, refresh_token_hash AS digest, expires_at AS expiry, revoked_at AS revoked
     FROM public.auth_sessions WHERE id = $1`, [sessionId],
  );
  const { rows: [{ count }] } = await db.query(
    'SELECT count(*)::integer AS count FROM public.auth_refresh_token_history WHERE session_id = $1',
    [sessionId],
  );
  return { ...session, historyCount: count };
}

async function waitForBlockedSessionLocks(count) {
  for (let attempt = 0; attempt < 70; attempt += 1) {
    const { rows: [row] } = await db.query(
      `SELECT count(*)::integer AS count FROM pg_stat_activity
       WHERE datname = current_database() AND wait_event_type = 'Lock'
         AND (query LIKE $1 OR query LIKE $2)`,
      ['%FOR UPDATE OF s%', '%SET revoked_at = clock_timestamp()%'],
    );
    if (row.count >= count) return;
    await delay(20);
  }
  assert.fail('Expected session requests to wait on PostgreSQL row locks');
}

async function race(session, ...actions) {
  const guard = await db.connect();
  const requests = [];
  try {
    await guard.query('BEGIN');
    await guard.query('SELECT id FROM public.auth_sessions WHERE id = $1 FOR UPDATE', [session.sessionId]);
    for (const [action, cookies] of actions) {
      requests.push(post(action, cookies).then((response) => response));
      await waitForBlockedSessionLocks(requests.length);
    }
  } finally {
    // Release the test lock only after all requests reach the database.
    try {
      await guard.query('ROLLBACK');
    } finally {
      guard.release();
    }
    await Promise.allSettled(requests);
  }
  return Promise.all(requests);
}

let stage = 'disposable database identity';
try {
  const { rows: [identity] } = await db.query(
    `SELECT current_database() AS name,
            to_regclass('public.auth_refresh_token_history') IS NOT NULL AS "hasHistory"`,
  );
  assert.deepEqual(identity, { name: 'wolfsense_session_test', hasHistory: true });
  const { rows: [empty] } = await db.query('SELECT count(*)::integer AS count FROM public.users');
  assert.equal(empty.count, 0, 'Use a fresh disposable database.');

  stage = 'health, registration, login and current public account';
  await request(app).get(`${api}/health`).expect(200);
  await request(app).get(`${api}/ready`).expect(200);
  const signup = await post('register').send({ ...credentials, fullName }).expect(201);
  const original = await login();
  const independent = await login();
  const publicUser = signup.body.data.user;
  assert.deepEqual((await me(original.access).expect(200)).body.data, { user: publicUser });
  const mismatched = signAccessToken(randomUUID(), original.sessionId);
  assert.equal((await me(mismatched).expect(401)).body.code, 'SESSION_INVALID');
  await db.query('UPDATE public.users SET email_verified_at = clock_timestamp() WHERE id = $1', [publicUser.id]);
  assert.equal((await me(original.access).expect(200)).body.data.user.isEmailVerified, true);
  console.log('Live health, readiness, registration, independent logins and current-user checks passed.');

  stage = 'absolute expiry, digest persistence and committed replay revocation';
  const before = await inspect(original.sessionId);
  const expiredAccess = signAccessToken(original.userId, original.sessionId, { issuedAt: 1, expiresIn: 1 });
  const rotated = await post('refresh', { ...original, access: expiredAccess }).expect(200);
  const replacements = readCookies(rotated);
  const after = await inspect(original.sessionId);
  assert.equal(verifyAccessToken(replacements.access).sessionId, original.sessionId);
  assert.equal(after.historyCount, 1);
  assert.equal(after.digest, hashRefreshToken(replacements.refresh));
  assert.equal(before.digest, hashRefreshToken(original.refresh));
  assert.notEqual(before.digest, after.digest);
  assert.equal(after.expiry.getTime(), before.expiry.getTime());
  const { rows: [history] } = await db.query(
    'SELECT token_hash AS digest, consumed_at FROM public.auth_refresh_token_history WHERE session_id = $1',
    [original.sessionId],
  );
  assert.equal(history.digest, before.digest);
  assert.ok(history.consumed_at instanceof Date);
  assert.equal((await post('refresh', { refresh: createRefreshToken().token }).expect(401)).body.code, 'INVALID_REFRESH_TOKEN');
  assert.equal((await inspect(original.sessionId)).revoked, null);
  const replay = await post('refresh', original).expect(401);
  assert.equal(replay.body.code, 'REFRESH_TOKEN_REUSED');
  assert.ok(replay.headers['set-cookie'].every((cookie) => cookie.includes('1970')));
  assert.ok((await inspect(original.sessionId)).revoked);
  await me(replacements.access).expect(401);
  await me(independent.access).expect(200);
  console.log('Live rotation kept the session ID and expiry, persisted only digests, and committed replay revocation before HTTP 401.');

  stage = 'two refresh requests waiting concurrently';
  const shared = await login();
  const results = await race(shared, ['refresh', shared], ['refresh', shared]);
  assert.deepEqual(results.map(({ status }) => status).sort(), [200, 401]);
  const winner = readCookies(results.find(({ status }) => status === 200));
  assert.equal(results.find(({ status }) => status === 401).body.code, 'REFRESH_TOKEN_REUSED');
  assert.equal((await inspect(shared.sessionId)).historyCount, 1);
  assert.ok((await inspect(shared.sessionId)).revoked);
  await me(winner.access).expect(401);
  await post('refresh', winner).expect(401);
  console.log('Live duplicate refresh had one rotation and one replay rejection. Even the winning replacement was unusable after revocation.');

  stage = 'refresh and logout lock races in both arrival orders';
  for (const actions of [['refresh', 'logout'], ['logout', 'refresh']]) {
    const session = await login();
    const expired = signAccessToken(session.userId, session.sessionId, { issuedAt: 1, expiresIn: 1 });
    const results = await race(session, ...actions.map((action) => [action, { ...session, access: expired }]));
    const [refreshResponse, logoutResponse] = actions[0] === 'refresh' ? results : [...results].reverse();
    assert.equal(logoutResponse.status, 200);
    assert.ok([200, 401].includes(refreshResponse.status));
    assert.ok((await inspect(session.sessionId)).revoked);
    await me(session.access).expect(401);
    if (refreshResponse.status === 200) await post('refresh', readCookies(refreshResponse)).expect(401);
    await me(independent.access).expect(200);
  }
  console.log('Live refresh/logout races were forced in both arrival orders. Revocation persisted and the independent session stayed active.');

  stage = 'refresh racing access-only logout';
  const accessOnly = await login();
  const [refreshed, signedLogout] = await race(accessOnly, ['refresh', accessOnly], ['logout', { access: accessOnly.access }]);
  assert.ok([200, 401].includes(refreshed.status));
  assert.equal(signedLogout.status, 200);
  assert.ok((await inspect(accessOnly.sessionId)).revoked);
  if (refreshed.status === 200) await me(readCookies(refreshed).access).expect(401);
  await me(independent.access).expect(200);
  console.log('Live access-only logout also contended with refresh and left the session revoked.');

  stage = 'overlapping refresh, replay and logout';
  const contested = await login();
  const current = readCookies(await post('refresh', contested).expect(200));
  const [rotation, reuse, logout] = await race(contested,
    ['refresh', current], ['refresh', contested], ['logout', current]);
  assert.ok([200, 401].includes(rotation.status));
  assert.equal(reuse.status, 401);
  assert.equal(reuse.body.code, 'REFRESH_TOKEN_REUSED');
  assert.equal(logout.status, 200);
  assert.ok((await inspect(contested.sessionId)).revoked);
  if (rotation.status === 200) await me(readCookies(rotation).access).expect(401);
  await me(independent.access).expect(200);
  console.log('Live refresh, replay and logout contended for the same row together. The final session remained revoked.');

  stage = 'real transaction rollback, database constraints and expiration';
  const rollback = await login();
  const unchanged = await inspect(rollback.sessionId);
  await db.query(`CREATE FUNCTION public.test_reject_rotation() RETURNS trigger LANGUAGE plpgsql
    AS $$ BEGIN RAISE EXCEPTION 'disposable update failure'; END; $$`);
  await db.query(`CREATE TRIGGER test_reject_rotation BEFORE UPDATE OF refresh_token_hash
    ON public.auth_sessions FOR EACH ROW EXECUTE FUNCTION public.test_reject_rotation()`);
  try {
    const failed = await post('refresh', rollback).expect(500);
    assert.equal(failed.body.code, 'INTERNAL_SERVER_ERROR');
    assert.equal(failed.headers['set-cookie'], undefined);
    assert.deepEqual(await inspect(rollback.sessionId), unchanged);
  } finally {
    await db.query('DROP TRIGGER test_reject_rotation ON public.auth_sessions');
    await db.query('DROP FUNCTION public.test_reject_rotation()');
  }
  await post('refresh', rollback).expect(200);
  await assert.rejects(db.query(
    'INSERT INTO public.auth_refresh_token_history (token_hash, session_id) VALUES ($1, $2)',
    ['raw-token-test-marker', rollback.sessionId],
  ), { code: '23514' });
  await assert.rejects(db.query(
    'INSERT INTO public.auth_refresh_token_history (token_hash, session_id) VALUES ($1, $2)',
    [history.digest, rollback.sessionId],
  ), { code: '23505' });
  await assert.rejects(db.query(
    'INSERT INTO public.auth_refresh_token_history (token_hash, session_id) VALUES ($1, $2)',
    [createRefreshToken().hash, randomUUID()],
  ), { code: '23503' });
  await db.query('DELETE FROM public.auth_sessions WHERE id = $1', [rollback.sessionId]);
  assert.equal((await inspect(rollback.sessionId)).historyCount, 0);
  await db.query("UPDATE public.auth_sessions SET expires_at = clock_timestamp() - interval '1 second' WHERE id = $1",
    [independent.sessionId]);
  assert.equal((await me(independent.access).expect(401)).body.code, 'SESSION_INVALID');
  assert.equal((await post('refresh', independent).expect(401)).body.code, 'SESSION_INVALID');
  await request(app).get(`${api}/health`).expect(200);
  await request(app).get(`${api}/ready`).expect(200);
  console.log('Live rollback, retry, digest and foreign-key constraints, cascade deletion, and session expiry passed.');
} catch (error) {
  console.error(`Live session verification failed at ${stage}.`);
  if (error instanceof assert.AssertionError && error.message.startsWith('Expected session requests')) {
    console.error(error.message);
  }
  process.exitCode = 1;
} finally {
  await closeDatabasePool();
}
