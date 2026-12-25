// Run from server/ against an empty, disposable PostgreSQL 18 database.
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
  await assert.rejects(db.query("UPDATE users SET role = 'ROOT'"), { code: '23514' });
  await assert.rejects(db.query('UPDATE users SET role = NULL'), { code: '23502' });
  const credentials = { email, password: 'disposable test password' };
  const signup = await post('register').send({ ...credentials, fullName: 'Admin Test' }).expect(201);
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
  const refresh = await post('refresh').set('Cookie', cookies).expect(200);
  assert.equal(refresh.body.data.user.role, 'ADMIN');
  await db.query("UPDATE users SET role = 'USER' WHERE email = $1", [email]);
  await check().expect(403);
  console.log('Admin migration, promotion, session and authorization checks passed.');
} finally {
  await closeDatabasePool();
}
