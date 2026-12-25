// Run against an empty disposable database with all eleven migrations applied.
import { execFileSync } from 'node:child_process';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import app from '../src/app.js';
import { env } from '../src/config/env.js';
import { closeDatabasePool, getPool } from '../src/db/index.js';
import { signAccessToken } from '../src/utils/token.js';

const url = new URL(env.DATABASE_URL);
const database = 'wolfsense_incident_read_test';
assert.ok(env.NODE_ENV === 'test' && !env.MONITOR_EXECUTION_ENABLED && !env.MONITOR_SCHEDULER_ENABLED &&
  url.hostname === '127.0.0.1' && url.pathname === '/' + database && url.port && !url.search && !url.hash &&
  url.port === process.env.WOLFSENSE_INCIDENT_READ_TEST_PORT, 'Use the explicitly identified disposable database.');

const db = getPool();
const rows = async (sql, params) => (await db.query(sql, params)).rows;
const path = '/api/v1/incidents';

async function account(label, verified = true) {
  const [{ id }] = await rows(`INSERT INTO users (email, full_name, password_hash, email_verified_at)
    VALUES ($1, 'Incident Reader', 'fixture', CASE WHEN $2 THEN now() END) RETURNING id`,
  [label + '@example.test', verified]);
  const [{ id: session }] = await rows(`INSERT INTO auth_sessions (user_id, refresh_token_hash, expires_at)
    VALUES ($1, $2, now() + interval '1 hour') RETURNING id`, [id, randomUUID().replaceAll('-', '').repeat(2)]);
  return { id, cookie: 'accessToken=' + signAccessToken(id, session) };
}

async function monitor(owner, name) {
  const [{ id }] = await rows(`INSERT INTO monitors (user_id, name, target_url, target_revision)
    VALUES ($1, $2, 'https://example.test/private', 2) RETURNING id`, [owner.id, name]);
  return id;
}

async function seed(monitorId, revision, status, startedAt, reason = null) {
  const [{ id }] = await rows(`INSERT INTO incidents (monitor_id, target_revision, status, started_at, ended_at, end_reason)
    VALUES ($1, $2, $3, $4, CASE WHEN $5::text IS NOT NULL THEN $4::timestamptz + interval '1 minute' END, $5)
    RETURNING id`, [monitorId, revision, status, startedAt, reason]);
  return id;
}

async function get(owner, filters = {}, status = 200) {
  const response = await request(app).get(path).query(filters).set('Cookie', owner.cookie)
    .expect(status).expect('Cache-Control', 'no-store');
  return status === 200 ? response.body.data : response.body;
}

try {
  const preferences = '/api/v1/alerts/preferences';
  const read = (cookie, status = 200) => request(app).get(preferences).set('Cookie', cookie)
    .expect('Cache-Control', 'no-store').expect(status);
  if (process.argv[2] === '--restart') {
    assert.equal((await read(process.env.TEST_COOKIE)).body.data.emailEnabled, true);
    await closeDatabasePool();
    process.exit(0);
  }
  const [identity] = await rows(`SELECT current_database() AS name, inet_server_port() AS port,
    (SELECT count(*)::int FROM pgmigrations) AS migrations, NOT EXISTS (SELECT 1 FROM users) AS empty`);
  assert.deepEqual(identity, { name: database, port: Number(url.port), migrations: 13, empty: true });
  const owner = await account('owner');
  const other = await account('other');
  const unverified = await account('pending', false);
  const write = (body, user = owner) => request(app).patch(preferences).set('Cookie', user.cookie)
    .set('X-CSRF-Protection', '1').send(body).expect('Cache-Control', 'no-store');
  await request(app).get(preferences).expect(401);
  await request(app).patch(preferences).set('X-CSRF-Protection', '1').send({ emailEnabled: true }).expect(401);
  await read(unverified.cookie, 403);
  await write({ emailEnabled: true }, unverified).expect(403);
  await request(app).patch(preferences).set('Cookie', owner.cookie).send({ emailEnabled: true }).expect(403);
  for (const body of [{}, { emailEnabled: 'true' }, { emailEnabled: true, userId: other.id },
    { emailEnabled: true, email: 'other@example.test' }]) await write(body).expect(400);
  await write({ emailEnabled: true }).set('X-WolfSense-Account', other.id).expect(409);
  const off = { emailEnabled: false, deliveryConfigured: false };
  assert.deepEqual((await read(owner.cookie)).body.data, off);
  for (let i = 0; i < 2; i++) {
    assert.deepEqual((await write({ emailEnabled: true }).expect(200)).body.data, { ...off, emailEnabled: true });
  }
  execFileSync(process.execPath, [process.argv[1], '--restart'], {
    env: { ...process.env, TEST_COOKIE: owner.cookie }, timeout: 15000,
  });
  assert.deepEqual((await read(other.cookie)).body.data, off);
  assert.deepEqual((await write({ emailEnabled: false }).expect(200)).body.data, off);
  console.log('Alert preferences passed authorization, validation, isolation and restart.');
  await request(app).get(path).expect(401).expect('Cache-Control', 'no-store');
  assert.equal((await get(unverified, {}, 403)).code, 'EMAIL_NOT_VERIFIED');
  const empty = { incidents: [], pagination: { limit: 20, hasMore: false, nextCursor: null } };
  assert.deepEqual(await get(owner), empty);

  const a = await monitor(owner, 'Original');
  const b = await monitor(owner, 'Second');
  const unused = await monitor(owner, 'Empty');
  const foreign = await monitor(other, 'Private');
  const tied = '2026-12-01T01:02:03.123456Z';
  const older = '2026-12-01T01:02:03.123455Z';
  const old = await seed(a, 1, 'CANCELLED', older, 'TARGET_CHANGED');
  const resolved = await seed(b, 2, 'RESOLVED', tied, 'RECOVERED');
  const open = await seed(a, 2, 'OPEN', tied);
  const otherId = await seed(foreign, 2, 'OPEN', older);
  await db.query('UPDATE monitors SET name = $2 WHERE id = $1', [a, 'Renamed']);
  const snapshot = () => rows('SELECT to_jsonb(i) AS incident FROM incidents i ORDER BY id');
  const before = await snapshot();
  const expected = [resolved, open].sort().reverse().concat(old);
  const ids = (page) => page.incidents.map((row) => row.id);
  const all = await get(owner);
  assert.deepEqual(ids(all), expected);
  assert.deepEqual(ids(await get(other)), [otherId]);
  assert.deepEqual(await get(owner, { monitorId: unused }), empty);
  assert.deepEqual(await get(owner, { monitorId: a, status: 'RESOLVED' }), empty);
  assert.deepEqual(ids(await get(owner, { monitorId: a })), [open, old]);
  assert.deepEqual(ids(await get(owner, { status: 'RESOLVED' })), [resolved]);
  assert.deepEqual((await get(owner, { status: 'OPEN' })).incidents, [
    { id: open, monitorId: a, monitorName: 'Renamed', targetRevision: 2, status: 'OPEN',
      startedAt: tied, endedAt: null, endReason: null, isHistorical: false },
  ]);
  assert.deepEqual((await get(owner, { monitorId: a, status: 'CANCELLED' })).incidents, [
    { id: old, monitorId: a, monitorName: 'Renamed', targetRevision: 1, status: 'CANCELLED',
      startedAt: older, endedAt: '2026-12-01T01:03:03.123455Z', endReason: 'TARGET_CHANGED', isHistorical: true },
  ]);
  for (const monitorId of [foreign, randomUUID()]) {
    const { code, message } = await get(owner, { monitorId, status: 'OPEN' }, 404);
    assert.deepEqual({ code, message }, { code: 'MONITOR_NOT_FOUND', message: 'Monitor not found.' });
  }
  let cursor;
  for (const id of expected) {
    const page = await get(owner, { limit: 1, cursor });
    assert.deepEqual(ids(page), [id]);
    cursor = page.pagination.nextCursor;
    assert.equal(page.pagination.hasMore, id !== old);
    if (id === old) assert.equal(cursor, null);
    else assert.ok(cursor);
  }
  const first = await get(owner, { monitorId: a, limit: 1 });
  cursor = first.pagination.nextCursor;
  assert.deepEqual(ids(await get(owner, { monitorId: a, cursor, limit: 50 })), [old]);
  assert.equal((await get(other, { monitorId: a, cursor }, 404)).code, 'MONITOR_NOT_FOUND');
  assert.equal((await get(owner, { monitorId: b, cursor }, 400)).code, 'INVALID_INCIDENT_CURSOR');
  assert.equal((await get(owner, { status: 'INVALID' }, 400)).code, 'VALIDATION_ERROR');
  assert.deepEqual(await snapshot(), before);
  console.log('Incident reads passed owner isolation, filters, exact fields, microsecond pagination and unchanged storage.');
} finally {
  await closeDatabasePool();
}
