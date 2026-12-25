// Run separately against a migrated, disposable wolfsense_monitor_api_test database.
import assert from 'node:assert/strict';
import dns from 'node:dns/promises';
import { setTimeout as delay } from 'node:timers/promises';
import request from 'supertest';
import { env } from '../src/config/env.js';
import { closeDatabasePool, getPool } from '../src/db/index.js';

env.MAX_MONITORS_PER_USER = 20;
env.MAX_ACTIVE_MONITORS_GLOBAL = 20;
const target = new URL(env.DATABASE_URL);
assert.ok(env.NODE_ENV === 'test' && target.hostname === '127.0.0.1' &&
  target.pathname === '/wolfsense_monitor_api_test' && target.port && !target.search && !target.hash &&
  target.port === process.env.WOLFSENSE_MONITOR_API_TEST_PORT, 'Use the explicitly identified disposable test database.');

const nativeResolver = dns.Resolver;
dns.Resolver = class FakeResolver {
  async resolve4(name) {
    if (name === 'example.com.') return ['8.8.8.8'];
    if (name === 'unsafe.example.com.') return ['10.20.30.40'];
    throw Object.assign(new Error('Unexpected synthetic hostname'), { code: 'ENOTFOUND' });
  }
  async resolve6(name) {
    assert.ok(['example.com.', 'unsafe.example.com.'].includes(name));
    return ['2606:4700::1111'];
  }
  cancel() {}
};

const { default: app } = await import('../src/app.js');
const db = getPool();
const api = '/api/v1';
const initialInput = { name: '  Production API  ', targetUrl: 'HTTPS://EXAMPLE.COM.:443/ready?format=short' };
const canonicalUrl = 'https://example.com/ready?format=short';

function post(path, cookie) {
  const call = request(app).post(api + path).set('X-CSRF-Protection', '1');
  return cookie ? call.set('Cookie', cookie) : call;
}

async function account(label, verified) {
  const credentials = { email: `${label}@example.test`, password: 'disposable monitor test password' };
  const identity = await post('/auth/register').send({ ...credentials, fullName: 'Monitor Test User' }).expect(201);
  const { id } = identity.body.data.user;
  if (verified) await db.query('UPDATE public.users SET email_verified_at = CURRENT_TIMESTAMP WHERE id = $1', [id]);
  const login = await post('/auth/login').send(credentials).expect(200);
  const cookie = login.headers['set-cookie'][0].split(';', 1)[0];
  assert.ok(cookie.startsWith('accessToken='));
  return { id, cookie };
}

async function ownerCount(userId) {
  const { rows: [row] } = await db.query('SELECT count(*)::integer AS count FROM public.monitors WHERE user_id = $1', [userId]);
  return row.count;
}

async function snapshotAuth() {
  const { rows: [row] } = await db.query(`
    SELECT
      (SELECT jsonb_agg(to_jsonb(u) ORDER BY id) FROM public.users u) AS users,
      (SELECT jsonb_agg(to_jsonb(s) ORDER BY id) FROM public.auth_sessions s) AS sessions
  `);
  return row;
}

async function waitForWaitingCreates() {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    const { rows: [row] } = await db.query(`
      SELECT count(*)::int AS count FROM pg_stat_activity
      WHERE datname = current_database() AND wait_event_type = 'Lock' AND query LIKE $1
    `, ['%FROM public.users WHERE id = $1 FOR NO KEY UPDATE%']);
    if (row.count === 2) return;
    await delay(20);
  }
  assert.fail('Both concurrent creations should reach the owner row lock.');
}

let stage = 'database identity';
try {
  const { rows: [identity] } = await db.query(`
    SELECT current_database() AS name, inet_server_port() AS port,
      (SELECT count(*)::int FROM public.pgmigrations) AS migrations,
      (SELECT count(*)::int FROM public.users) AS users,
      (SELECT count(*)::int FROM public.monitors) AS monitors
  `);
  assert.deepEqual(identity, { name: 'wolfsense_monitor_api_test', port: Number(target.port), migrations: 14, users: 0, monitors: 0 });

  stage = 'setup and health';
  await request(app).get(api + '/health').expect(200);
  await request(app).get(api + '/ready').expect(200);
  const owner = await account('monitor-owner', true);
  const other = await account('second-owner', true);
  const unverified = await account('pending-owner', false);
  const authBefore = await snapshotAuth();

  stage = 'ownership, canonical URL and API defaults';
  const created = await post('/monitors', owner.cookie).send(initialInput).expect(201);
  assert.equal(created.headers['cache-control'], 'no-store');
  const monitor = created.body.data.monitor;
  assert.deepEqual(Object.keys(monitor).sort(), [
    'createdAt', 'id', 'intervalSeconds', 'isActive', 'name', 'pausedByAdmin', 'targetUrl', 'updatedAt',
  ]);
  assert.equal(monitor.name, 'Production API');
  assert.equal(monitor.targetUrl, canonicalUrl);
  assert.equal(monitor.intervalSeconds, 300);
  assert.equal(monitor.isActive, true);
  assert.equal(monitor.createdAt, monitor.updatedAt);
  const { rows: [stored] } = await db.query('SELECT user_id, target_url, created_at FROM public.monitors WHERE id = $1', [monitor.id]);
  assert.deepEqual(stored, { user_id: owner.id, target_url: canonicalUrl, created_at: new Date(monitor.createdAt) });

  stage = 'unsafe, unauthorized and spoofed requests';
  const noVerification = await post('/monitors', unverified.cookie).send(initialInput).expect(403);
  assert.equal(noVerification.body.code, 'EMAIL_NOT_VERIFIED');
  const blocked = await post('/monitors', owner.cookie)
    .send({ ...initialInput, targetUrl: 'https://unsafe.example.com/' }).expect(400);
  assert.equal(blocked.body.code, 'MONITOR_TARGET_NOT_ALLOWED');
  const invalid = await post('/monitors', owner.cookie).send({ ...initialInput, targetUrl: '/ready' }).expect(400);
  assert.equal(invalid.body.code, 'INVALID_MONITOR_URL');
  const spoofed = await post('/monitors', owner.cookie).send({ ...initialInput, userId: other.id }).expect(400);
  assert.equal(spoofed.body.code, 'VALIDATION_ERROR');
  assert.equal(await ownerCount(owner.id), 1);
  assert.equal(await ownerCount(other.id), 0);
  assert.equal(await ownerCount(unverified.id), 0);

  stage = 'paused monitors, final slot contention and independent quotas';
  await db.query(`
    INSERT INTO public.monitors (user_id, name, target_url, is_active, next_check_at)
    SELECT $1, 'Paused fixture', $2, false, NULL FROM generate_series(1, 18)
  `, [owner.id, canonicalUrl]);
  assert.equal(await ownerCount(owner.id), 19);
  const guard = await db.connect();
  let concurrent;
  try {
    await guard.query('BEGIN');
    await guard.query('SELECT id FROM public.users WHERE id = $1 FOR NO KEY UPDATE', [owner.id]);
    concurrent = Promise.allSettled([
      post('/monitors', owner.cookie).send(initialInput),
      post('/monitors', owner.cookie).send(initialInput),
    ]);
    await waitForWaitingCreates();
  } finally {
    try { await guard.query('ROLLBACK'); } finally { guard.release(); }
    await concurrent;
  }
  const results = await concurrent;
  assert.ok(results.every((result) => result.status === 'fulfilled'));
  const responses = results.map((result) => result.value);
  assert.deepEqual(responses.map((response) => response.status).sort((a, b) => a - b), [201, 409]);
  assert.equal(responses.find((response) => response.status === 409).body.code, 'MONITOR_LIMIT_REACHED');
  assert.equal(await ownerCount(owner.id), 20);
  const afterLimit = await post('/monitors', owner.cookie).send(initialInput).expect(409);
  assert.equal(afterLimit.body.code, 'MONITOR_LIMIT_REACHED');
  await post('/monitors', other.cookie).send(initialInput).expect(201);
  assert.equal(await ownerCount(other.id), 1);

  stage = 'commit rollback and connection reuse';
  await db.query(`
    CREATE FUNCTION public.fail_fixture_monitor_commit() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN RAISE EXCEPTION 'Synthetic commit failure'; END;
    $$;
    CREATE CONSTRAINT TRIGGER fail_fixture_monitor_commit AFTER INSERT ON public.monitors
    DEFERRABLE INITIALLY DEFERRED FOR EACH ROW WHEN (NEW.name = 'Commit failure fixture')
    EXECUTE FUNCTION public.fail_fixture_monitor_commit()
  `);
  const failure = await post('/monitors', other.cookie).send({ ...initialInput, name: 'Commit failure fixture' }).expect(500);
  assert.equal(failure.body.code, 'INTERNAL_SERVER_ERROR');
  assert.doesNotMatch(failure.text, /Synthetic commit failure|Commit failure fixture|example\.com/);
  assert.equal(await ownerCount(other.id), 1);
  await post('/monitors', other.cookie).send(initialInput).expect(201);
  assert.equal(await ownerCount(other.id), 2);
  stage = 'lowered limits and cross-owner activation contention';
  env.MAX_MONITORS_PER_USER = 2;
  env.MAX_ACTIVE_MONITORS_GLOBAL = 3;
  const mutate = (account, id, active) => request(app).patch(api + '/monitors/' + id)
    .set('Cookie', account.cookie).set('X-CSRF-Protection', '1').send({ isActive: active });
  const activeCount = async () => (await db.query('SELECT count(*)::int AS n FROM monitors WHERE is_active')).rows[0].n;
  assert.equal(await activeCount(), 4);
  await post('/monitors', owner.cookie).send(initialInput).expect(409);
  assert.equal(await ownerCount(owner.id), 20);
  const { rows: [otherMonitor] } = await db.query('SELECT id FROM monitors WHERE user_id = $1', [other.id]);
  await mutate(owner, monitor.id, true).expect(200);
  await mutate(owner, monitor.id, false).expect(200);
  assert.equal((await mutate(owner, monitor.id, true).expect(409)).body.code, 'GLOBAL_MONITOR_LIMIT_REACHED');
  await mutate(other, otherMonitor.id, false).expect(200);
  const contenders = [[owner, monitor.id], [other, otherMonitor.id]];
  const race = await Promise.all(contenders.map(([account, id]) => mutate(account, id, true)));
  assert.deepEqual(race.map((r) => r.status).sort(), [200, 409]);
  assert.equal(await activeCount(), 3);
  const [winner, winnerId] = contenders[race.findIndex((r) => r.status === 200)];
  await request(app).delete(api + '/monitors/' + winnerId).set('Cookie', winner.cookie)
    .set('X-CSRF-Protection', '1').expect(200);
  assert.equal(await activeCount(), 2);
  if (winner !== other) {
    await request(app).delete(api + '/monitors/' + otherMonitor.id).set('Cookie', other.cookie)
      .set('X-CSRF-Protection', '1').expect(200);
  }
  await post('/monitors', other.cookie).send(initialInput).expect(201);
  assert.equal(await activeCount(), 3);
  env.MAX_MONITORS_PER_USER = 3;
  assert.equal((await post('/monitors', other.cookie).send(initialInput).expect(409)).body.code, 'GLOBAL_MONITOR_LIMIT_REACHED');
  assert.deepEqual(await snapshotAuth(), authBefore);
  await request(app).get(api + '/health').expect(200);
  await request(app).get(api + '/ready').expect(200);
  console.log('Live monitor API passed canonical storage, ownership, authentication, duplicate targets, quota contention, paused records, commit rollback, health and readiness.');
} catch (error) {
  console.error(`Monitor API verification failed at ${stage} (${error.code ?? error.name}).`);
  process.exitCode = 1;
} finally {
  dns.Resolver = nativeResolver;
  await closeDatabasePool();
}
