// Run separately on a fresh, disposable PostgreSQL database.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { Client } from 'pg';

const databaseName = 'wolfsense_monitors_test';
const target = URL.canParse(process.env.DATABASE_URL) ? new URL(process.env.DATABASE_URL) : null;
assert.ok(process.env.NODE_ENV === 'test' && target && ['postgres:', 'postgresql:'].includes(target.protocol) &&
  target.hostname === '127.0.0.1' && target.pathname === `/${databaseName}` && !target.search && !target.hash &&
  target.port && target.port === process.env.WOLFSENSE_MONITORS_TEST_PORT,
  'Monitor verification requires an explicitly identified disposable PostgreSQL database.');

const serverDir = fileURLToPath(new URL('../', import.meta.url));
const cli = fileURLToPath(import.meta.resolve('node-pg-migrate/bin/node-pg-migrate'));
const db = new Client({
  connectionString: target.href,
  connectionTimeoutMillis: 5_000,
  statement_timeout: 5_000,
});
const indexName = 'monitors_owner_created_id_idx';
const url = 'https://example.test/health';
const name = 'Shared health check';

function migrate(direction, count) {
  const result = spawnSync(process.execPath, [
    cli, direction, String(count), '--config-file', 'migrate.config.mjs', '--single-transaction', '--lock',
  ], {
    cwd: serverDir,
    timeout: 30_000,
    stdio: 'ignore',
    env: {
      ...process.env,
      ACCESS_TOKEN_SECRET: 'invalid-runtime-secret',
      OTP_HMAC_SECRET: 'invalid-runtime-secret',
      SMTP_SECURE: 'invalid-runtime-setting',
    },
  });
  assert.equal(result.status, 0, `Migration ${direction} failed.`);
}

async function migrationHistory() {
  const { rows } = await db.query('SELECT name FROM public.pgmigrations ORDER BY id');
  return rows.map((row) => row.name);
}

async function addMonitor(userId, monitorName = name, targetUrl = url) {
  const { rows: [monitor] } = await db.query(
    'INSERT INTO public.monitors (user_id, name, target_url) VALUES ($1, $2, $3) RETURNING *',
    [userId, monitorName, targetUrl],
  );
  return monitor;
}

async function snapshotAuth() {
  const { rows: [snapshot] } = await db.query(`
    SELECT
      (SELECT jsonb_agg(to_jsonb(u) ORDER BY id) FROM public.users u) AS users,
      (SELECT jsonb_agg(to_jsonb(s) ORDER BY id) FROM public.auth_sessions s) AS sessions,
      (SELECT jsonb_agg(to_jsonb(h) ORDER BY token_hash) FROM public.auth_refresh_token_history h) AS history,
      (SELECT jsonb_agg(to_jsonb(e) ORDER BY id) FROM public.email_verification_challenges e) AS email_challenges,
      (SELECT jsonb_agg(to_jsonb(p) ORDER BY id) FROM public.password_reset_challenges p) AS reset_challenges
  `);
  return snapshot;
}

let stage = 'disposable database identity';
try {
  await db.connect();
  const { rows: [identity] } = await db.query(`
    SELECT current_database() AS name, inet_server_port() AS port,
           NOT EXISTS (SELECT 1 FROM pg_catalog.pg_tables WHERE schemaname = 'public') AS empty
  `);
  assert.deepEqual(identity, { name: databaseName, port: Number(target.port), empty: true });

  stage = 'existing migrations and account fixtures';
  const files = (await readdir(new URL('../migrations/', import.meta.url)))
    .filter((file) => /^\d+_.+\.js$/.test(file)).sort().map((file) => file.slice(0, -3));
  const monitorPosition = files.findIndex((migration) => migration.endsWith('_create-monitors'));
  assert.equal(monitorPosition, 6);
  const previousMigrations = files.slice(0, monitorPosition);
  const expectedMigrations = files.slice(0, monitorPosition + 1);
  migrate('up', previousMigrations.length);
  assert.deepEqual(await migrationHistory(), previousMigrations);
  const { rows: [owner, other] } = await db.query(`
    INSERT INTO public.users (email, full_name, password_hash, email_verified_at)
    VALUES ($1, 'Monitor Test Owner', 'fixture-hash', CURRENT_TIMESTAMP),
           ($2, 'Second Test Owner', 'fixture-hash', CURRENT_TIMESTAMP)
    RETURNING id, email
  `, ['owner@example.test', 'other@example.test']);
  const { rows: [session] } = await db.query(`
    INSERT INTO public.auth_sessions (user_id, refresh_token_hash, expires_at)
    VALUES ($1, $2, CURRENT_TIMESTAMP + INTERVAL '1 day') RETURNING id
  `, [owner.id, 'a'.repeat(64)]);
  await db.query('INSERT INTO public.auth_refresh_token_history (token_hash, session_id) VALUES ($1, $2)',
    ['b'.repeat(64), session.id]);
  await db.query(`
    INSERT INTO public.email_verification_challenges (user_id, email, otp_hash, expires_at)
    VALUES ($1, $2, $3, CURRENT_TIMESTAMP + INTERVAL '10 minutes')
  `, [owner.id, owner.email, 'c'.repeat(64)]);
  await db.query(`
    INSERT INTO public.password_reset_challenges (user_id, email, otp_hash, expires_at)
    VALUES ($1, $2, $3, CURRENT_TIMESTAMP + INTERVAL '10 minutes')
  `, [owner.id, owner.email, 'd'.repeat(64)]);
  const originalAuth = await snapshotAuth();

  stage = 'additive monitor migration, column types and defaults';
  migrate('up', 1);
  assert.deepEqual(await migrationHistory(), expectedMigrations);
  assert.deepEqual(await snapshotAuth(), originalAuth);
  const { rows: columns } = await db.query(`
    SELECT column_name, data_type, is_nullable, character_maximum_length
    FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'monitors'
    ORDER BY ordinal_position
  `);
  assert.deepEqual(columns.map((column) => [column.column_name, column.data_type, column.character_maximum_length]), [
    ['id', 'uuid', null], ['user_id', 'uuid', null], ['name', 'character varying', 100],
    ['target_url', 'text', null], ['interval_seconds', 'integer', null], ['is_active', 'boolean', null],
    ['created_at', 'timestamp with time zone', null], ['updated_at', 'timestamp with time zone', null],
  ]);
  assert.ok(columns.every((column) => column.is_nullable === 'NO'));
  const initial = await addMonitor(owner.id);
  assert.match(initial.id, /^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/i);
  assert.equal(initial.interval_seconds, 300);
  assert.equal(initial.is_active, true);
  assert.ok(initial.created_at instanceof Date && Number.isFinite(initial.created_at.getTime()));
  assert.deepEqual(initial.updated_at, initial.created_at);

  stage = 'owner, input and interval constraints';
  await assert.rejects(addMonitor(randomUUID()), { code: '23503', constraint: 'monitors_user_id_fkey' });
  await assert.rejects(addMonitor(null), { code: '23502', column: 'user_id' });
  await assert.rejects(addMonitor(owner.id, null), { code: '23502', column: 'name' });
  await assert.rejects(addMonitor(owner.id, name, null), { code: '23502', column: 'target_url' });
  for (const invalidName of ['', ' \t\n', ' Leading', 'Trailing\t']) {
    await assert.rejects(addMonitor(owner.id, invalidName), { code: '23514', constraint: 'monitors_name_trimmed_check' });
  }
  await assert.rejects(addMonitor(owner.id, 'a'.repeat(101)), { code: '22001' });
  await assert.rejects(addMonitor(owner.id, name, ''), { code: '23514', constraint: 'monitors_target_url_length_check' });
  for (const invalidUrl of [' \t', 'example.test', 'ftp://example.test/']) {
    await assert.rejects(addMonitor(owner.id, name, invalidUrl), { code: '23514', constraint: 'monitors_target_url_scheme_check' });
  }
  const maxUrl = `HTTP://example.test/${'a'.repeat(2048 - 'HTTP://example.test/'.length)}`;
  assert.equal((await addMonitor(other.id, 'n'.repeat(100), maxUrl)).target_url.length, 2048);
  await assert.rejects(addMonitor(owner.id, name, maxUrl + 'a'), { code: '23514', constraint: 'monitors_target_url_length_check' });
  for (const interval of [60, 300, 900, 1800, 3600]) {
    const { rows: [paused] } = await db.query(`
      INSERT INTO public.monitors (user_id, name, target_url, interval_seconds, is_active)
      VALUES ($1, $2, $3, $4, false) RETURNING interval_seconds, is_active
    `, [other.id, name, url, interval]);
    assert.deepEqual(paused, { interval_seconds: interval, is_active: false });
  }
  for (const interval of [0, 120, 7200]) {
    await assert.rejects(db.query('UPDATE public.monitors SET interval_seconds = $1 WHERE id = $2', [interval, initial.id]),
      { code: '23514', constraint: 'monitors_interval_seconds_check' });
  }
  await assert.rejects(db.query('UPDATE public.monitors SET interval_seconds = NULL WHERE id = $1', [initial.id]),
    { code: '23502', column: 'interval_seconds' });
  await assert.rejects(db.query('UPDATE public.monitors SET is_active = NULL WHERE id = $1', [initial.id]),
    { code: '23502', column: 'is_active' });

  stage = 'owner index, duplicate targets, ordered pages and cascading ownership';
  const { rows: indexes } = await db.query(
    "SELECT indexname, indexdef FROM pg_indexes WHERE schemaname = 'public' AND tablename = 'monitors' ORDER BY indexname",
  );
  assert.deepEqual(indexes.map((index) => index.indexname), [indexName, 'monitors_pkey']);
  assert.match(indexes[0].indexdef, /USING btree \(user_id, created_at DESC, id DESC\)$/);
  const tiedTime = new Date('2025-01-02T00:00:00.000Z');
  const olderTime = new Date('2025-01-01T00:00:00.000Z');
  const lowerId = '00000000-0000-4000-8000-000000000001';
  const higherId = '00000000-0000-4000-8000-000000000002';
  await db.query('UPDATE public.monitors SET created_at = $1 WHERE id = $2', [olderTime, initial.id]);
  await db.query(`
    INSERT INTO public.monitors (id, user_id, name, target_url, created_at)
    VALUES ($1, $3, $4, $5, $6), ($2, $3, $4, $5, $6)
  `, [lowerId, higherId, owner.id, name, url, tiedTime]);
  const { rows: firstPage } = await db.query(`
    SELECT id, created_at FROM public.monitors WHERE user_id = $1
    ORDER BY created_at DESC, id DESC LIMIT 1
  `, [owner.id]);
  assert.deepEqual(firstPage, [{ id: higherId, created_at: tiedTime }]);
  const { rows: secondPage } = await db.query(`
    SELECT id FROM public.monitors WHERE user_id = $1 AND (created_at, id) < ($2, $3)
    ORDER BY created_at DESC, id DESC LIMIT 2
  `, [owner.id, firstPage[0].created_at, firstPage[0].id]);
  assert.deepEqual(secondPage.map((row) => row.id), [lowerId, initial.id]);
  const beforeCascade = await db.query('SELECT * FROM public.monitors WHERE user_id = $1 ORDER BY id', [owner.id]);
  await db.query('DELETE FROM public.users WHERE id = $1', [other.id]);
  assert.equal((await db.query('SELECT id FROM public.monitors WHERE user_id = $1', [other.id])).rowCount, 0);
  assert.deepEqual((await db.query('SELECT * FROM public.monitors WHERE user_id = $1 ORDER BY id', [owner.id])).rows,
    beforeCascade.rows);
  const retainedAuth = await snapshotAuth();
  assert.deepEqual(retainedAuth, { ...originalAuth, users: originalAuth.users.filter((user) => user.id !== other.id) });

  stage = 'monitor rollback and reapplication';
  migrate('down', 1);
  assert.deepEqual(await migrationHistory(), previousMigrations);
  const { rows: [afterRollback] } = await db.query(
    "SELECT to_regclass('public.monitors') AS table_name, to_regclass($1) AS index_name", [`public.${indexName}`],
  );
  assert.deepEqual(afterRollback, { table_name: null, index_name: null });
  assert.deepEqual(await snapshotAuth(), retainedAuth);
  migrate('up', 1);
  assert.deepEqual(await migrationHistory(), expectedMigrations);
  assert.deepEqual(await snapshotAuth(), retainedAuth);
  assert.equal((await db.query('SELECT id FROM public.monitors')).rowCount, 0);
  assert.equal((await addMonitor(owner.id)).user_id, owner.id);
  console.log('Monitor migration, constraints, owner pagination, cascade, rollback, auth preservation, and reapplication passed.');
} catch (error) {
  console.error(`Monitor verification failed at ${stage} (${error.code ?? error.name}).`);
  process.exitCode = 1;
} finally {
  await db.end();
}
