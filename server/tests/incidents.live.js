// Run from server/ against a fresh disposable PostgreSQL database.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

const url = new URL(process.env.DATABASE_URL);
assert.ok(process.env.NODE_ENV === 'test' && url.hostname === '127.0.0.1' &&
  url.pathname === '/wolfsense_incidents_test' && url.port && !url.search && !url.hash &&
  url.port === process.env.WOLFSENSE_INCIDENTS_TEST_PORT, 'Use the explicitly identified disposable test database.');

const db = new pg.Client({ connectionString: url.href });
const cli = fileURLToPath(import.meta.resolve('node-pg-migrate/bin/node-pg-migrate'));
function migrate(direction, count) {
  const result = spawnSync(process.execPath, [
    cli, direction, String(count), '--config-file', 'migrate.config.mjs', '--single-transaction', '--lock',
  ], { timeout: 30_000, stdio: 'ignore' });
  assert.equal(result.status, 0, 'Migration ' + direction + ' failed.');
}

async function rows(sql, params) {
  return (await db.query(sql, params)).rows;
}

const snapshot = () => rows(`SELECT to_jsonb(m) AS monitor, to_jsonb(c) AS observation
  FROM monitors m JOIN monitor_checks c ON c.monitor_id = m.id`);
const start = '2026-01-01T05:30:00+05:30';
const end = '2026-01-01T00:05:00Z';
await db.connect();
try {
  assert.deepEqual(await rows("SELECT tablename FROM pg_tables WHERE schemaname = 'public'"), []);
  migrate('up', 9);
  const [{ id }] = await rows(`WITH owner AS (
    INSERT INTO users (email, full_name, password_hash)
    VALUES ('incident@example.test', 'Incident Fixture', 'fixture-hash') RETURNING id
  ) INSERT INTO monitors (user_id, name, target_url)
    SELECT id, 'Fixture', 'https://example.test/' FROM owner RETURNING id`);
  await rows(`INSERT INTO monitor_checks
    (monitor_id, target_revision, source, outcome, failure_code, duration_ms, checked_at)
    VALUES ($1, 1, 'SCHEDULED', 'DOWN', 'TIMEOUT', 5000, $2)`, [id, start]);
  const before = await snapshot();
  assert.equal(before.length, 1);
  migrate('up', 1);
  assert.deepEqual(await snapshot(), before);
  assert.deepEqual(await rows('SELECT * FROM incidents'), []);

  const insert = (status, ended = null, reason = null, revision = 1, started = start) =>
    rows(`INSERT INTO incidents (monitor_id, target_revision, status, started_at, ended_at, end_reason)
      VALUES ($1, $2, $3, $4, $5, $6) RETURNING *`, [id, revision, status, started, ended, reason]);
  for (const values of [
    ['INVALID'], ['OPEN', end], ['OPEN', null, 'RECOVERED'], ['OPEN', null, null, 0],
    ['OPEN', null, null, 1, '-infinity'], ['RESOLVED', null, 'RECOVERED'], ['RESOLVED', end],
    ['RESOLVED', end, 'MONITOR_PAUSED'], ['CANCELLED', end, 'RECOVERED'], ['CANCELLED', end],
    ['RESOLVED', 'infinity', 'RECOVERED'], ['RESOLVED', '2025-12-31T23:59:59Z', 'RECOVERED'],
  ]) {
    await assert.rejects(insert(...values), { code: '23514' });
  }
  const [open] = await insert('OPEN');
  assert.equal(open.started_at.toISOString(), '2026-01-01T00:00:00.000Z');
  assert.deepEqual(open.created_at, open.updated_at);
  await assert.rejects(rows("UPDATE incidents SET updated_at = created_at - interval '1 second'"),
    { code: '23514' });
  await assert.rejects(insert('OPEN', null, null, 2), { code: '23505', constraint: 'incidents_open_monitor_idx' });
  await rows(`UPDATE incidents SET status = 'RESOLVED', ended_at = $1, end_reason = 'RECOVERED',
    updated_at = CURRENT_TIMESTAMP WHERE id = $2`, [end, open.id]);
  await insert('CANCELLED', end, 'MONITOR_PAUSED');
  await insert('CANCELLED', end, 'TARGET_CHANGED');
  await insert('OPEN');
  migrate('down', 1);
  assert.deepEqual(await rows("SELECT to_regclass('public.incidents') AS name"), [{ name: null }]);
  assert.deepEqual(await snapshot(), before);
  migrate('up', 1);
  await insert('OPEN');
  await insert('RESOLVED', end, 'RECOVERED');
  await rows('DELETE FROM monitor_checks WHERE monitor_id = $1', [id]);
  assert.equal((await rows('SELECT id FROM incidents')).length, 2);
  await rows('DELETE FROM monitors WHERE id = $1', [id]);
  assert.deepEqual(await rows('SELECT id FROM incidents'), []);
  const preference = () => rows('SELECT incident_email_alerts_enabled AS enabled FROM users');
  migrate('up', 1);
  assert.deepEqual(await preference(), [{ enabled: false }]);
  await rows('UPDATE users SET incident_email_alerts_enabled = true');
  migrate('down', 1);
  await assert.rejects(preference, { code: '42703' });
  migrate('up', 1);
  assert.deepEqual(await preference(), [{ enabled: false }]);
  console.log('Preference migration, rollback and reapplication passed.');
  console.log('Incident migration, constraints, rollback, reapplication, retention and cascade passed.');
} finally {
  await db.end();
}
