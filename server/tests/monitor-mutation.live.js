// Run separately against a migrated, disposable wolfsense_monitor_mutation_test database.
import assert from 'node:assert/strict';
import dns from 'node:dns/promises';
import { setTimeout as delay } from 'node:timers/promises';
import request from 'supertest';
import { env } from '../src/config/env.js';
import { closeDatabasePool, getPool } from '../src/db/index.js';

// Exercise two full pages independently of the deployment defaults.
env.MAX_MONITORS_PER_USER = 20;
env.MAX_ACTIVE_MONITORS_GLOBAL = 21;
const target = new URL(env.DATABASE_URL);
assert.ok(env.NODE_ENV === 'test' && target.hostname === '127.0.0.1' &&
  target.pathname === '/wolfsense_monitor_mutation_test' && target.port && !target.search && !target.hash &&
  target.port === process.env.WOLFSENSE_MONITOR_MUTATION_TEST_PORT, 'Use the explicitly identified disposable test database.');

const nativeResolver = dns.Resolver;
const dnsStarted = Promise.withResolvers();
const releaseDns = Promise.withResolvers();
let dnsCalls = 0;
dns.Resolver = class FakeResolver {
  async resolve4(host) {
    dnsCalls++;
    if (host === 'unsafe.example.com.') return ['127.0.0.1'];
    if (host === 'race.example.com.') {
      dnsStarted.resolve();
      await releaseDns.promise;
    }
    return ['8.8.8.8'];
  }
  async resolve6() { return ['2606:4700::1111']; }
  cancel() { releaseDns.resolve(); }
};

const { default: app } = await import('../src/app.js');
const db = getPool();
const base = '/api/v1/monitors';
const storedUrl = 'https://offline.example.test/ready';

async function account(label) {
  const credentials = { email: `${label}@example.test`, password: 'disposable monitor login password' };
  const register = await request(app).post('/api/v1/auth/register').set('X-CSRF-Protection', '1')
    .send({ ...credentials, fullName: 'Monitor Test Owner' }).expect(201);
  const { id } = register.body.data.user;
  await db.query('UPDATE public.users SET email_verified_at = CURRENT_TIMESTAMP WHERE id = $1', [id]);
  const login = await request(app).post('/api/v1/auth/login').set('X-CSRF-Protection', '1').send(credentials).expect(200);
  return { id, cookie: login.headers['set-cookie'][0].split(';', 1)[0] };
}

function api(method, owner, id) {
  return request(app)[method](id ? `${base}/${id}` : base)
    .set('Cookie', owner.cookie).set('X-CSRF-Protection', '1');
}

async function detail(owner, id) {
  return (await api('get', owner, id).expect(200)).body.data.monitor;
}

async function seed(owner, count) {
  return (await db.query(`
    INSERT INTO public.monitors (user_id, name, target_url, interval_seconds, created_at, updated_at)
    SELECT $1, 'Seed monitor', $2, 900, $3, $3 FROM generate_series(1, $4::integer) RETURNING id
  `, [owner.id, storedUrl, '2026-01-01T01:02:03.456789Z', count])).rows.map(({ id }) => id);
}

async function waitForBlockedUpdates() {
  for (let attempt = 0; attempt < 80; attempt++) {
    const { rows: [row] } = await db.query(`
      SELECT count(*)::int AS count FROM pg_stat_activity
      WHERE datname = current_database() AND wait_event_type = 'Lock' AND query LIKE $1
    `, ['%FOR NO KEY UPDATE%']);
    if (row.count === 2) return;
    await delay(20);
  }
  assert.fail('Expected two concurrent updates waiting for the owner and monitor locks.');
}

let stage = 'disposable database identity';
try {
  const { rows: [identity] } = await db.query(`
    SELECT current_database() AS name, inet_server_port() AS port,
      (SELECT count(*)::int FROM public.pgmigrations) AS migrations,
      (SELECT count(*)::int FROM public.users) AS users,
      (SELECT count(*)::int FROM public.monitors) AS monitors
  `);
  assert.deepEqual(identity, { name: 'wolfsense_monitor_mutation_test', port: Number(target.port), migrations: 13, users: 0, monitors: 0 });
  const owner = await account('mutation-owner');
  const other = await account('mutation-other');
  const [id, raceId] = await seed(owner, 20);
  const [otherId] = await seed(other, 1);
  const { targetRevision: initialRevision, ...initial } = await detail(owner, id);
  const unrelated = await detail(other, otherId);

  stage = 'partial edits and explicit state';
  const renamed = await api('patch', owner, id).send({ name: 'Renamed' }).expect(200);
  assert.equal(renamed.headers['cache-control'], 'no-store');
  const updatedAt = renamed.body.data.monitor.updatedAt;
  assert.ok(Date.parse(updatedAt) > Date.parse(initial.updatedAt));
  assert.deepEqual(renamed.body.data.monitor, { ...initial, name: 'Renamed', updatedAt });
  const interval = await api('patch', owner, id).send({ intervalSeconds: 60 }).expect(200);
  assert.deepEqual(interval.body.data.monitor, { ...initial, name: 'Renamed', intervalSeconds: 60,
    updatedAt: interval.body.data.monitor.updatedAt });
  for (const isActive of [false, false, true, true]) {
    const result = await api('patch', owner, id).send({ isActive }).expect(200);
    assert.deepEqual(result.body.data.monitor, { ...interval.body.data.monitor, isActive, updatedAt: result.body.data.monitor.updatedAt });
    const paused = await api('get', owner).query({ isActive: 'false', limit: 20 }).expect(200);
    assert.equal(paused.body.data.monitors.some((item) => item.id === id), !isActive);
    assert.equal((await detail(owner, id)).targetRevision, initialRevision);
  }
  const first = await api('get', owner).query({ limit: 10 }).expect(200);
  const second = await api('get', owner).query({ limit: 10, cursor: first.body.data.pagination.nextCursor }).expect(200);
  assert.equal(new Set([...first.body.data.monitors, ...second.body.data.monitors].map((item) => item.id)).size, 20);
  assert.equal(dnsCalls, 0);

  stage = 'owner isolation and URL admission';
  const response = await api('patch', owner, id).send({ targetUrl: 'HTTPS://EXAMPLE.COM.:443/ready?a=1' }).expect(200);
  const canonical = response.body.data.monitor;
  assert.equal(canonical.targetUrl, 'https://example.com/ready?a=1');
  assert.equal((await api('patch', owner, id).send({ targetUrl: 'https://unsafe.example.com/' }).expect(400)).body.code,
    'MONITOR_TARGET_NOT_ALLOWED');
  assert.deepEqual(await detail(owner, id), { ...canonical, targetRevision: initialRevision + 1 });
  const checksBefore = dnsCalls;
  for (const targetId of [otherId, '00000000-0000-4000-8000-000000000099']) {
    const missing = await api('patch', owner, targetId).send({ targetUrl: 'https://example.com/' }).expect(404);
    assert.equal(missing.body.code, 'MONITOR_NOT_FOUND');
    assert.equal((await api('delete', owner, targetId).expect(404)).body.code, 'MONITOR_NOT_FOUND');
  }
  assert.equal(dnsCalls, checksBefore);

  stage = 'concurrent partial updates';
  const guard = await db.connect();
  let updates;
  try {
    await guard.query('BEGIN');
    await guard.query('SELECT id FROM public.monitors WHERE id = $1 FOR UPDATE', [id]);
    updates = Promise.allSettled([
      api('patch', owner, id).send({ name: 'Concurrent name' }).expect(200),
      api('patch', owner, id).send({ intervalSeconds: 1800 }).expect(200),
    ]);
    await waitForBlockedUpdates();
  } finally {
    try { await guard.query('ROLLBACK'); } finally { guard.release(); }
    await updates;
  }
  assert.ok((await updates).every((result) => result.status === 'fulfilled'));
  const merged = await detail(owner, id);
  assert.deepEqual(merged, { ...canonical, targetRevision: initialRevision + 1,
    name: 'Concurrent name', intervalSeconds: 1800, updatedAt: merged.updatedAt });

  stage = 'deletion during DNS and quota release';
  assert.equal((await api('post', owner).send({ name: 'Replacement', targetUrl: 'https://example.com/' }).expect(409)).body.code,
    'MONITOR_LIMIT_REACHED');
  const pending = Promise.allSettled([api('patch', owner, raceId).send({ targetUrl: 'https://race.example.com/' }).expect(404)]);
  try {
    await Promise.race([dnsStarted.promise, delay(1800).then(() => assert.fail('The update did not reach fake DNS.'))]);
    const deleted = await api('delete', owner, raceId).expect(200);
    assert.deepEqual(deleted.body, { success: true, message: 'Monitor deleted successfully.' });
  } finally {
    releaseDns.resolve();
    await pending;
  }
  const [raced] = await pending;
  assert.equal(raced.status, 'fulfilled');
  assert.equal(raced.value.body.code, 'MONITOR_NOT_FOUND');
  await api('get', owner, raceId).expect(404);
  await api('delete', owner, raceId).expect(404);
  await api('post', owner).send({ name: 'Replacement', targetUrl: 'https://example.com/' }).expect(201);
  assert.deepEqual(await detail(other, otherId), unrelated);
  assert.equal((await api('get', owner).query({ limit: 20 }).expect(200)).body.data.monitors.length, 20);

  await request(app).get('/api/v1/health').expect(200);
  await request(app).get('/api/v1/ready').expect(200);
  console.log('Live monitor mutations passed partial edits, state filters, cursor traversal, ownership, concurrent edits, deletion during DNS, and quota release.');
} catch (error) {
  console.error(`Monitor mutation verification failed at ${stage} (${error.code ?? error.name}).`);
  process.exitCode = 1;
} finally {
  dns.Resolver = nativeResolver;
  await closeDatabasePool();
}
