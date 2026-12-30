// Run from server/ against an empty, disposable PostgreSQL 18 database.
import { randomUUID } from 'node:crypto';
import { findIncidentEmail } from '../src/repositories/incident.repository.js';
import { findOwnerMonitorCheckSnapshot, listDueMonitorIds, reserveDueMonitor } from '../src/repositories/monitor.repository.js';
import { recordMonitorCheck } from '../src/services/monitor-check.service.js';
import { acquireMonitorExecution } from '../src/services/monitor-execution.service.js';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import request from 'supertest';
import app from '../src/app.js';
import { env } from '../src/config/env.js';
import { closeDatabasePool, getPool } from '../src/db/index.js';

const url = new URL(env.DATABASE_URL);
assert.ok(env.NODE_ENV === 'test' && url.hostname === '127.0.0.1' && url.port &&
  url.port === process.env.WOLFSENSE_ADMIN_TEST_PORT && !url.search && !url.hash &&
  url.pathname === '/wolfsense_admin_test' && process.env.WOLF_PRIVATE_LEDGER !== 'true');
const db = getPool();
const cli = fileURLToPath(import.meta.resolve('node-pg-migrate/bin/node-pg-migrate'));
function run(...args) {
  return spawnSync(process.execPath, args, { timeout: 30000, encoding: 'utf8' });
}
function migrate(count) {
  const result = run(cli, 'up', String(count), '--config-file', 'migrate.config.mjs');
  assert.equal(result.status, 0, 'Migration failed');
}
const promote = (email) => run('src/cli/promote-admin.js', email).status;
const email = 'owner@example.test';
const post = (path) => request(app).post('/api/v1/auth/' + path).set('X-CSRF-Protection', '1');
const admin = () => request(app).get('/api/v1/auth/admin');
try {
  assert.equal((await db.query("SELECT 1 FROM pg_tables WHERE schemaname='public'")).rowCount, 0);
  migrate(11);
  const { rows: [original] } = await db.query(`INSERT INTO users (email, full_name, password_hash)
    VALUES ('old@example.test', 'Existing User', 'fixture') RETURNING *`);
  migrate(1);
  assert.deepEqual((await db.query('SELECT * FROM users')).rows, [{ ...original, role: 'USER' }]);
  migrate(1);
  assert.deepEqual((await db.query('SELECT * FROM users')).rows, [{ ...original, role: 'USER', is_suspended: false }]);
  await assert.rejects(db.query("UPDATE users SET role = 'ROOT'"), { code: '23514' });
  await assert.rejects(db.query('UPDATE users SET role = NULL'), { code: '23502' });
  const { rows: [legacy] } = await db.query(`INSERT INTO monitors (user_id, name, target_url, is_active, next_check_at)
    VALUES ($1, 'Legacy', 'https://example.test', false, NULL) RETURNING *`, [original.id]);
  migrate(2);
  assert.deepEqual((await db.query('SELECT * FROM monitors')).rows, [{ ...legacy, paused_by_admin: false }]);
  await db.query('DELETE FROM monitors WHERE id = $1', [legacy.id]);
  const credentials = { email, password: 'disposable test password' };
  const signup = await post('register').send({ ...credentials, fullName: 'Admin Test' }).expect(201);
  assert.equal(signup.body.data.user.isSuspended, false);
  assert.equal(signup.body.data.user.role, 'USER');
  assert.equal(promote('missing@example.test'), 1);
  assert.equal(promote(email), 1);
  await admin().expect(401);
  await db.query('UPDATE users SET email_verified_at = now() WHERE email = $1', [email]);
  const login = await post('login').send(credentials).expect(200);
  assert.equal(login.body.data.user.role, 'USER');
  const cookies = login.headers['set-cookie'].map((cookie) => cookie.split(';')[0]);
  const check = () => admin().set('Cookie', cookies);
  await check().set('role', 'ADMIN').expect(403);
  assert.equal(promote('  ' + email.toUpperCase() + ' '), 0);
  assert.equal(promote(email), 0);
  assert.equal((await check().expect(200)).body.data.user.role, 'ADMIN');
  const adminId = login.body.data.user.id;
  const normal = { email: 'normal@example.test', password: credentials.password };
  const registered = await post('register').send({ ...normal, fullName: 'Test Owner' }).expect(201);
  const owner = registered.body.data.user.id;
  await db.query('UPDATE users SET email_verified_at = now(), incident_email_alerts_enabled = true WHERE id = $1', [owner]);
  const signedIn = await post('login').send(normal).expect(200);
  const session = signedIn.headers['set-cookie'].map((cookie) => cookie.split(';')[0]);
  const action = (id, verb, cookie = cookies) => request(app)[verb === 'delete' ? 'delete' : 'post'](
    '/api/v1/admin/monitors/' + id + (verb === 'delete' ? '' : '/' + verb))
    .set('Cookie', cookie).set('X-CSRF-Protection', '1');
  const change = (id = owner) => request(app).patch('/api/v1/admin/users/' + id + '/suspension')
    .set('X-CSRF-Protection', '1');
  const suspend = (isSuspended) => change().set('Cookie', cookies).send({ isSuspended });
  await change().send({ isSuspended: true }).expect(401);
  await change().set('Cookie', session).send({ isSuspended: true }).expect(403);
  await change(adminId).set('Cookie', cookies).send({ isSuspended: true }).expect(403);
  await change(randomUUID()).set('Cookie', cookies).send({ isSuspended: true }).expect(404);
  await change('%E0%A4%A').set('Cookie', cookies).send({ isSuspended: true }).expect(400);
  await change('invalid').set('Cookie', cookies).send({ isSuspended: true }).expect(400);
  await change().set('Cookie', cookies).send({ isSuspended: 'true' }).expect(400);
  await change().set('Cookie', cookies).send({ isSuspended: true, role: 'ADMIN' }).expect(400);
  const { rows: [first, second, paused, other] } = await db.query(
    `INSERT INTO monitors (user_id, name, target_url, is_active, next_check_at) VALUES
      ($1, 'First', 'https://example.com', true, now()),
      ($1, 'Second', 'https://example.com', true, now()),
      ($1, 'Paused', 'https://example.com', false, NULL),
      ($2, 'Other', 'https://example.com', true, now()) RETURNING *`, [owner, adminId],
  );
  for (const existing of [first, second, paused, other]) existing.paused_by_admin = false;
  assert.deepEqual((await db.query('SELECT * FROM monitors WHERE id = $1', [paused.id])).rows[0], paused);
  const read = (path) => request(app).get('/api/v1/admin/' + path);
  const asAdmin = (path) => read(path).set('Cookie', cookies);
  for (const path of ['stats', 'users', 'monitors']) {
    await read(path).expect(401);
    await read(path).set('Cookie', session).expect(403);
    await asAdmin(path).query({ unexpected: 1 }).expect(400);
  }
  const stats = async () => (await asAdmin('stats').expect(200)).body.data;
  const users = async (query = {}) => (await asAdmin('users').query(query).expect(200)).body.data;
  assert.deepEqual(await stats(), { totalUsers: 3, activeUsers: 3, suspendedUsers: 0,
    totalMonitors: 4, activeMonitors: 3, pausedMonitors: 1, activeMonitorLimit: env.MAX_ACTIVE_MONITORS_GLOBAL });
  const page = await users({ limit: 1 });
  assert.equal(page.pagination.hasMore, true);
  assert.deepEqual(Object.keys(page.users[0]).sort(), ['activeMonitors', 'createdAt', 'email', 'fullName',
    'id', 'isEmailVerified', 'isSuspended', 'role', 'totalMonitors']);
  const next = await users({ cursor: page.pagination.nextCursor });
  assert.equal(next.pagination.hasMore, false);
  assert.equal(new Set([...page.users, ...next.users].map((u) => u.id)).size, 3);
  const found = (await users({ search: 'TEST ow' })).users;
  assert.equal(found.length, 1);
  assert.equal(found[0].id, owner);
  assert.equal(found[0].activeMonitors, 2);
  assert.equal(found[0].totalMonitors, 3);
  assert.equal((await users({ search: 'OLD@' })).users[0].totalMonitors, 0);
  assert.deepEqual((await users({ search: '%' })).users, []);
  for (const query of [{ limit: 0 }, { limit: 21 }, { status: 'disabled' }, { cursor: 'invalid' },
    { search: 'a'.repeat(255) }, { status: 'active', cursor: page.pagination.nextCursor }]) {
    await asAdmin('users').query(query).expect(400);
  }
  const snapshot = await findOwnerMonitorCheckSnapshot(owner, first.id);
  const result = { outcome: 'UP', statusCode: 200, durationMs: 5, responseTimeMs: 4,
    failureCode: null, checkedAt: new Date().toISOString() };
  const saved = await recordMonitorCheck(snapshot, result, 'MANUAL', randomUUID());
  assert.equal(saved.status, 'stored');
  const { rows: [incident] } = await db.query(
    "INSERT INTO incidents (monitor_id, target_revision, status, started_at) VALUES ($1, 1, 'OPEN', now()) RETURNING id",
    [first.id],
  );
  assert.ok(await findIncidentEmail(incident.id));
  const settings = async () => (await asAdmin('settings').expect(200)).body.data;
  const patch = (body, cookie = cookies) => request(app).patch('/api/v1/admin/settings')
    .set('Cookie', cookie).set('X-CSRF-Protection', '1').send(body);
  const defaults = { registrationEnabled: true, monitoringEnabled: true, incidentEmailsEnabled: true };
  assert.deepEqual(await settings(), defaults);
  await read('settings').expect(401);
  await read('settings').set('Cookie', session).expect(403);
  await patch(defaults, '').expect(401);
  await patch(defaults, session).expect(403);
  await request(app).patch('/api/v1/admin/settings').set('Cookie', cookies).send(defaults).expect(403);
  for (const body of [{}, { monitoringEnabled: 0 }, { incidentEmailsEnabled: 'false' }, { unsupported: true }]) {
    await patch(body).expect(400);
  }
  await patch({ registrationEnabled: false }).expect(200);
  const applicant = { ...credentials, email: 'new@example.test', fullName: 'Registration Fixture' };
  assert.equal((await post('register').send(applicant).expect(403)).body.code, 'REGISTRATION_DISABLED');
  assert.equal((await request(app).get('/api/v1/auth/registration-status').expect(200)).body.data.registrationEnabled, false);
  await post('login').send(normal).expect(200);
  const runningBeforeDisable = acquireMonitorExecution(first.id, 'SCHEDULED');
  await patch({ monitoringEnabled: false }).expect(200);
  assert.equal(runningBeforeDisable.signal.aborted, true);
  runningBeforeDisable.release();
  assert.deepEqual(await settings(), { ...defaults, monitoringEnabled: false, registrationEnabled: false });
  const restart = run('--input-type=module', '-e', `
    import { readSettings } from './src/repositories/settings.repository.js';
    import { closeDatabasePool } from './src/db/index.js';
    if ((await readSettings()).monitoringEnabled !== false) process.exitCode = 1;
    await closeDatabasePool();
  `);
  assert.equal(restart.status, 0);
  assert.deepEqual(await listDueMonitorIds(20, []), []);
  assert.equal(await reserveDueMonitor(first.id), undefined);
  const disabled = await request(app).post('/api/v1/monitors/' + first.id + '/checks')
    .set('Cookie', session).set('X-CSRF-Protection', '1').send({ attemptId: randomUUID() }).expect(403);
  assert.equal(disabled.body.code, 'MONITORING_DISABLED');
  assert.equal((await recordMonitorCheck(snapshot, result, 'SCHEDULED', randomUUID())).reason, 'MONITORING_DISABLED');
  assert.equal((await db.query('SELECT status FROM incidents')).rows[0].status, 'OPEN');
  assert.equal((await db.query('SELECT count(*)::int AS n FROM monitor_checks')).rows[0].n, 1);
  assert.deepEqual((await db.query('SELECT * FROM monitors WHERE id = $1', [first.id])).rows[0], first);
  assert.equal(await findIncidentEmail(incident.id), undefined);
  await patch({ monitoringEnabled: true, incidentEmailsEnabled: false }).expect(200);
  assert.equal(await findIncidentEmail(incident.id), undefined);
  assert.equal((await listDueMonitorIds(20, [])).length, 3);
  assert.ok(await reserveDueMonitor(first.id));
  assert.equal(await reserveDueMonitor(first.id), undefined);
  await patch({ registrationEnabled: true, incidentEmailsEnabled: true }).expect(200);
  assert.ok(await findIncidentEmail(incident.id));
  assert.deepEqual(await settings(), defaults);
  // A failed cancellation must roll back both the owner flag and monitor pause.
  await db.query(`CREATE FUNCTION reject_cancel() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN RAISE EXCEPTION 'fixture'; END; $$;
    CREATE TRIGGER reject_cancel BEFORE UPDATE ON incidents FOR EACH ROW EXECUTE FUNCTION reject_cancel()`);
  await suspend(true).expect(500);
  await db.query('DROP TRIGGER reject_cancel ON incidents');
  assert.equal((await db.query('SELECT is_suspended FROM users WHERE id = $1', [owner])).rows[0].is_suspended, false);
  assert.equal((await db.query('SELECT is_active FROM monitors WHERE id = $1', [first.id])).rows[0].is_active, true);
  const running = acquireMonitorExecution(first.id, 'SCHEDULED');
  await suspend(true).expect(200);
  await suspend(true).expect(200);
  assert.equal((await users({ status: 'suspended' })).users[0].id, owner);
  assert.equal((await users({ status: 'active' })).users.length, 2);
  assert.deepEqual(await stats(), { totalUsers: 3, activeUsers: 2, suspendedUsers: 1,
    totalMonitors: 4, activeMonitors: 1, pausedMonitors: 3, activeMonitorLimit: env.MAX_ACTIVE_MONITORS_GLOBAL });
  await action(first.id, 'resume').expect(403);
  assert.ok(running.signal.aborted);
  assert.equal(promote(normal.email), 1);
  assert.equal((await recordMonitorCheck(snapshot, result, 'SCHEDULED', randomUUID())).reason, 'MONITOR_PAUSED');
  assert.equal(await findIncidentEmail(incident.id), undefined);
  assert.deepEqual((await db.query('SELECT status, end_reason FROM incidents')).rows,
    [{ status: 'CANCELLED', end_reason: 'MONITOR_PAUSED' }]);
  const monitor = async (id) => (await db.query('SELECT * FROM monitors WHERE id = $1', [id])).rows[0];
  assert.deepEqual(await monitor(paused.id), paused);
  assert.deepEqual(await monitor(other.id), other);
  assert.deepEqual(await listDueMonitorIds(10, []), [other.id]);
  assert.equal(await reserveDueMonitor(first.id), undefined);
  assert.equal((await monitor(second.id)).next_check_at, null);
  const api = (method, path) => request(app)[method]('/api/v1/' + path)
    .set('Cookie', session).set('X-CSRF-Protection', '1');
  const path = 'monitors/' + first.id;
  for (const call of [api('post', 'monitors').send({ name: 'Test', targetUrl: 'https://example.com' }),
    api('patch', path).send({ name: 'Edited' }), api('patch', path).send({ isActive: true }),
    api('post', path + '/checks').send({ attemptId: randomUUID() })]) {
    assert.equal((await call.expect(403)).body.code, 'ACCOUNT_SUSPENDED');
  }
  await api('get', 'monitors').expect(200);
  await api('get', 'incidents').expect(200);
  assert.equal((await api('get', path + '/checks').expect(200)).body.data.checks.length, 1);
  await api('delete', 'monitors/' + second.id).expect(200);
  assert.equal((await post('login').send(normal).expect(200)).body.data.user.isSuspended, true);
  assert.equal((await post('refresh').set('Cookie', session).expect(200)).body.data.user.isSuspended, true);
  await suspend(false).expect(200);
  await suspend(false).expect(200);
  assert.deepEqual((await users({ status: 'suspended' })).users, []);
  assert.equal((await stats()).activeUsers, 3);
  assert.equal((await api('get', 'auth/me').expect(200)).body.data.user.isSuspended, false);
  assert.equal(await findIncidentEmail(incident.id), undefined);
  assert.equal((await monitor(first.id)).is_active, false);
  await api('patch', path).send({ isActive: true }).expect(200);
  assert.equal((await monitor(first.id)).is_active, true);
  assert.equal((await recordMonitorCheck(snapshot, result, 'SCHEDULED', randomUUID(), running.signal)).status, 'discarded');
  running.release();
  const monitors = async (query) => (await asAdmin('monitors').query(query).expect(200)).body.data;
  const foundMonitor = await monitors({ search: 'FIRST', owner: 'Normal@', status: 'up' });
  assert.equal(foundMonitor.monitors.length, 1);
  assert.equal(foundMonitor.monitors[0].ownerId, owner);
  assert.equal(foundMonitor.monitors[0].ownerEmail, normal.email);
  assert.equal((await monitors({ search: 'example.com', ownerId: owner })).monitors.length, 2);
  const firstPage = await monitors({ limit: 1 });
  const rest = await monitors({ cursor: firstPage.pagination.nextCursor });
  assert.equal(new Set([...firstPage.monitors, ...rest.monitors].map((item) => item.id)).size, 3);
  await asAdmin('monitors').query({ ownerId: 'invalid' }).expect(400);
  await asAdmin('monitors').query({ status: 'paused', cursor: firstPage.pagination.nextCursor }).expect(400);
  for (const verb of ['pause', 'resume', 'delete']) {
    await action(first.id, verb, session).expect(403);
    await action(first.id, verb, '').expect(401);
    await action(first.id, verb).send({ intervalSeconds: 60 }).expect(400);
  }
  const attempt = acquireMonitorExecution(first.id, 'MANUAL');
  await action(first.id, 'pause').expect(200);
  await action(first.id, 'pause').expect(200);
  assert.ok(attempt.signal.aborted);
  attempt.release();
  assert.equal((await monitors({ status: 'admin-paused' })).monitors[0].id, first.id);
  assert.equal(await reserveDueMonitor(first.id), undefined);
  await api('patch', path).send({ pausedByAdmin: false }).expect(400);
  await api('patch', path).send({ isActive: false, name: 'Renamed' }).expect(200);
  assert.equal((await api('patch', path).send({ isActive: true, intervalSeconds: 60 }).expect(403)).body.code,
    'MONITOR_ADMIN_PAUSED');
  const limit = env.MAX_ACTIVE_MONITORS_GLOBAL;
  env.MAX_ACTIVE_MONITORS_GLOBAL = 1;
  await action(first.id, 'resume').expect(409);
  assert.equal((await monitor(first.id)).paused_by_admin, true);
  env.MAX_ACTIVE_MONITORS_GLOBAL = limit;
  await action(first.id, 'resume').expect(200);
  assert.equal((await monitor(first.id)).interval_seconds, first.interval_seconds);
  assert.equal((await monitor(first.id)).paused_by_admin, false);
  assert.equal((await api('get', path + '/checks').expect(200)).body.data.checks.length, 1);
  await action(first.id, 'delete').expect(200);
  await action(first.id, 'delete').expect(404);
  assert.equal((await db.query('SELECT id FROM monitor_checks')).rowCount, 0);
  assert.equal((await db.query('SELECT id FROM incidents')).rowCount, 0);
  assert.equal((await stats()).totalMonitors, 2);
  await post('register').send(applicant).expect(201);
  const refresh = await post('refresh').set('Cookie', cookies).expect(200);
  assert.equal(refresh.body.data.user.role, 'ADMIN');
  await db.query("UPDATE users SET role = 'USER' WHERE email = $1", [email]);
  await check().expect(403);
  console.log('Admin migration, suspension, promotion, session and authorization checks passed.');
} finally {
  await closeDatabasePool();
}
