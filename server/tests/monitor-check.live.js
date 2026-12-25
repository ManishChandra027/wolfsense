// Run separately on a fresh, disposable PostgreSQL database.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readdir } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { monitorCheckFailures, monitorHttpFailureCode } from '../src/config/monitor.js';
import { closeDatabasePool, getPool } from '../src/db/index.js';
import { insertMonitorCheck } from '../src/repositories/monitor-check.repository.js';
import { deleteOwnerMonitor, findOwnerMonitorCheckSnapshot, updateOwnerMonitor } from '../src/repositories/monitor.repository.js';
import { recordMonitorCheck } from '../src/services/monitor-check.service.js';
import { updateMonitor } from '../src/services/monitor.service.js';

const databaseName = 'wolfsense_monitor_check_test';
const target = URL.canParse(process.env.DATABASE_URL) ? new URL(process.env.DATABASE_URL) : null;
assert.ok(process.env.NODE_ENV === 'test' && target && ['postgres:', 'postgresql:'].includes(target.protocol) &&
  target.hostname === '127.0.0.1' && target.pathname === '/' + databaseName && !target.search && !target.hash &&
  target.port && target.port === process.env.WOLFSENSE_MONITOR_CHECK_TEST_PORT,
  'Check storage verification requires an explicitly identified disposable PostgreSQL database.');

const db = getPool();
const serverDir = fileURLToPath(new URL('../', import.meta.url));
const cli = fileURLToPath(import.meta.resolve('node-pg-migrate/bin/node-pg-migrate'));
const originalUrl = 'https://8.8.8.8/health';
const changedUrl = 'https://1.1.1.1/health';
const up = {
  outcome: 'UP', statusCode: 204, responseTimeMs: 17, durationMs: 18,
  failureCode: null, checkedAt: '2026-01-01T01:02:03.123456Z',
};
const noResponse = { ...up, statusCode: null, responseTimeMs: null };
const discarded = (reason) => ({ status: 'discarded', reason });
const snapshot = (userId, id) => findOwnerMonitorCheckSnapshot(userId, id);
const record = (target, result = up, id = randomUUID()) => recordMonitorCheck(target, result, 'MANUAL', id);

function migrate(direction, count) {
  const result = spawnSync(process.execPath, [
    cli, direction, String(count), '--config-file', 'migrate.config.mjs', '--single-transaction', '--lock',
  ], { cwd: serverDir, timeout: 30_000, stdio: 'ignore' });
  assert.equal(result.status, 0, 'Migration ' + direction + ' failed.');
}

async function rows(sql, values) {
  return (await db.query(sql, values)).rows;
}

async function migrationHistory() {
  return (await rows('SELECT name FROM public.pgmigrations ORDER BY id')).map(({ name }) => name);
}

async function authData() {
  const [data] = await rows(`
    SELECT
      (SELECT jsonb_agg(to_jsonb(u) ORDER BY id) FROM public.users u) AS users,
      (SELECT jsonb_agg(to_jsonb(s) ORDER BY id) FROM public.auth_sessions s) AS sessions,
      (SELECT jsonb_agg(to_jsonb(h) ORDER BY token_hash) FROM public.auth_refresh_token_history h) AS history,
      (SELECT jsonb_agg(to_jsonb(e) ORDER BY id) FROM public.email_verification_challenges e) AS email_challenges,
      (SELECT jsonb_agg(to_jsonb(p) ORDER BY id) FROM public.password_reset_challenges p) AS reset_challenges
  `);
  return data;
}

async function addMonitor(userId) {
  const [row] = await rows(`
    INSERT INTO public.monitors (user_id, name, target_url) VALUES ($1, 'Check fixture', $2) RETURNING id
  `, [userId, originalUrl]);
  return row.id;
}

async function history(id) {
  return rows(`
    SELECT id, target_revision FROM public.monitor_checks WHERE monitor_id = $1 ORDER BY checked_at DESC, id DESC
  `, [id]);
}

async function waitForBlocked(prefix, expected = 1) {
  for (let attempt = 0; attempt < 80; attempt++) {
    const [{ count }] = await rows(`
      SELECT count(*)::int AS count FROM pg_stat_activity
      WHERE datname = current_database() AND wait_event_type = 'Lock' AND query LIKE $1
    `, [prefix + '%']);
    if (count >= expected) return;
    await delay(15);
  }
  assert.fail('Expected PostgreSQL lock contention.');
}

// Each tracked promise is observed even if the test fails before releasing the lock.
async function holdTransaction(work) {
  const client = await db.connect();
  const pending = [];
  function track(operation) {
    operation.catch(() => {});
    pending.push(operation);
  }
  try {
    await client.query('BEGIN');
    await work(client, track);
    await client.query('COMMIT');
  } finally {
    try { await client.query('ROLLBACK'); } finally {
      client.release();
      await Promise.allSettled(pending);
    }
  }
  return Promise.all(pending);
}

let stage = 'disposable database identity';
try {
  const [identity] = await rows(`
    SELECT current_database() AS name, inet_server_port() AS port,
       NOT EXISTS (SELECT 1 FROM pg_catalog.pg_tables WHERE schemaname = 'public') AS empty
  `);
  assert.deepEqual(identity, { name: databaseName, port: Number(target.port), empty: true });

  stage = 'existing migrations and fixtures';
  const migrations = (await readdir(new URL('../migrations/', import.meta.url)))
    .filter((file) => /^\d+_.+\.js$/.test(file)).sort().map((file) => file.slice(0, -3));
  const position = migrations.findIndex((name) => name.endsWith('_create-monitor-checks'));
  assert.equal(position, 7);
  const previous = migrations.slice(0, position);
  const expected = migrations.slice(0, position + 1);
  migrate('up', previous.length);
  assert.deepEqual(await migrationHistory(), previous);

  const [owner, other, cascadeOwner] = await rows(`
    INSERT INTO public.users (email, full_name, password_hash)
    SELECT email, 'Check Fixture Owner', 'fixture-hash' FROM unnest($1::text[]) AS email RETURNING id, email
  `, [['owner@example.test', 'other@example.test', 'cascade@example.test']]);
  const [session] = await rows(`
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
  const originalAuth = await authData();
  const monitorId = await addMonitor(owner.id);
  const otherId = await addMonitor(other.id);
  const cascadeId = await addMonitor(cascadeOwner.id);

  stage = 'additive migration and indexes';
  migrate('up', 1);
  assert.deepEqual(await migrationHistory(), expected);
  assert.deepEqual(await authData(), originalAuth);
  const initial = await snapshot(owner.id, monitorId);
  const unrelated = await snapshot(other.id, otherId);
  assert.deepEqual(initial, { id: monitorId, userId: owner.id, targetUrl: originalUrl, targetRevision: 1, isActive: true });
  assert.equal((await snapshot(owner.id, await addMonitor(owner.id))).targetRevision, 1);
  assert.equal(await snapshot(other.id, monitorId), undefined);
  const indexes = await rows(`
    SELECT indexname, indexdef FROM pg_indexes
    WHERE schemaname = 'public' AND tablename = 'monitor_checks' ORDER BY indexname
  `);
  assert.deepEqual(indexes.map((index) => index.indexname),
    ['monitor_checks_current_target_idx', 'monitor_checks_history_idx', 'monitor_checks_pkey']);
  assert.match(indexes[0].indexdef, /\(monitor_id, target_revision, checked_at DESC, id DESC\)$/);
  assert.match(indexes[1].indexdef, /\(monitor_id, checked_at DESC, id DESC\)$/);
  await assert.rejects(db.query('UPDATE public.monitors SET target_revision = 0 WHERE id = $1', [monitorId]),
    { code: '23514', constraint: 'monitors_target_revision_positive_check' });

  stage = 'exact timestamps, status classifications and schema constraints';
  const lowerId = '00000000-0000-4000-8000-000000000001';
  const higherId = '00000000-0000-4000-8000-000000000002';
  const olderId = '00000000-0000-4000-8000-000000000003';
  const attempt = await record(initial, up, lowerId);
  assert.equal(attempt.status, 'stored');
  assert.deepEqual(attempt.check, { id: lowerId, monitorId, targetRevision: 1, source: 'MANUAL', ...up });
  assert.equal((await record(initial, up, higherId)).status, 'stored');
  assert.equal((await record(initial, { ...up, checkedAt: '2026-01-01T01:02:03.123455Z' }, olderId)).status, 'stored');
  assert.deepEqual((await history(monitorId)).map(({ id }) => id), [higherId, lowerId, olderId]);
  assert.deepEqual(await record(unrelated, up, lowerId), discarded('DUPLICATE_ATTEMPT'));

  function directInsert(result, overrides = {}) {
    return insertMonitorCheck(db, { id: randomUUID(), monitorId, targetRevision: 1, source: 'SCHEDULED', result, ...overrides });
  }
  for (const statusCode of [200, 299, 300, 301, 302, 303, 304, 305, 306, 307, 308, 404, 599]) {
    const failureCode = monitorHttpFailureCode(statusCode);
    const result = { ...up, statusCode, failureCode, outcome: failureCode ? 'DOWN' : 'UP', durationMs: 60_000 };
    assert.equal((await directInsert(result)).statusCode, statusCode);
  }
  for (const failureCode of monitorCheckFailures.target) {
    assert.equal((await directInsert({ ...noResponse, outcome: 'DOWN', failureCode })).failureCode, failureCode);
  }
  for (const failureCode of monitorCheckFailures.unknown) {
    const result = await record(initial, { ...noResponse, outcome: 'UNKNOWN', failureCode });
    assert.equal(result.check.outcome, 'UNKNOWN');
    assert.equal(result.check.failureCode, failureCode);
  }
  for (const failureCode of monitorCheckFailures.skipped) {
    const skipped = { ...noResponse, outcome: 'UNKNOWN', failureCode };
    assert.deepEqual(await record(initial, skipped), { status: 'skipped', reason: failureCode });
    await assert.rejects(directInsert(skipped), { code: '23514', constraint: 'monitor_checks_outcome_check' });
  }

  for (const change of [
    { outcome: 'BAD' }, { ...noResponse, outcome: 'UP' }, { failureCode: 'TLS_ERROR' },
    { outcome: 'DOWN', statusCode: 301, failureCode: 'HTTP_STATUS_ERROR' },
    { outcome: 'DOWN', statusCode: 304, failureCode: 'REDIRECT_NOT_FOLLOWED' },
    { ...noResponse, outcome: 'DOWN', failureCode: null },
    { ...noResponse, outcome: 'UNKNOWN', failureCode: 'UNSUPPORTED' },
    { outcome: 'UNKNOWN', failureCode: 'DNS_UNAVAILABLE' },
  ]) {
    await assert.rejects(directInsert({ ...up, ...change }), { code: '23514', constraint: 'monitor_checks_outcome_check' });
  }
  for (const change of [
    { responseTimeMs: null }, { statusCode: null, outcome: 'DOWN', failureCode: 'TLS_ERROR' },
    { durationMs: -1 }, { responseTimeMs: -1 }, { responseTimeMs: 19 },
  ]) {
    await assert.rejects(directInsert({ ...up, ...change }), { code: '23514', constraint: 'monitor_checks_status_timing_check' });
  }
  for (const statusCode of [199, 600]) {
    await assert.rejects(directInsert({ ...up, statusCode }), { code: '23514' });
  }
  await assert.rejects(directInsert({ ...up, checkedAt: null }), { code: '23502', column: 'checked_at' });
  await assert.rejects(directInsert({ ...up, checkedAt: 'infinity' }), { code: '23514', constraint: 'monitor_checks_checked_at_finite_check' });
  await assert.rejects(directInsert(up, { source: 'EXTERNAL' }), { code: '23514', constraint: 'monitor_checks_source_check' });
  await assert.rejects(directInsert(up, { targetRevision: 0 }), { code: '23514', constraint: 'monitor_checks_target_revision_positive_check' });
  await assert.rejects(directInsert(up, { monitorId: randomUUID() }), { code: '23503', constraint: 'monitor_checks_monitor_id_fkey' });
  const [generated] = await rows(`
    INSERT INTO public.monitor_checks (monitor_id, target_revision, source, outcome, status_code,
      response_time_ms, duration_ms, checked_at)
    VALUES ($1, 1, 'SCHEDULED', 'UP', 200, 1, 1, $2) RETURNING id
  `, [monitorId, up.checkedAt]);
  assert.match(generated.id, /^[\da-f-]{36}$/);

  stage = 'canonical updates, stale results and historical revisions';
  // PATCH locks the owner and checks the current suspension flag.
  const remaining = migrations.length - expected.length;
  migrate('up', remaining);
  const same = await updateMonitor(owner.id, monitorId, { targetUrl: 'HTTPS://8.8.8.8:443/health' });
  assert.equal(same.targetUrl, originalUrl);
  assert.equal(Object.hasOwn(same, 'targetRevision'), false);
  assert.equal((await snapshot(owner.id, monitorId)).targetRevision, 1);
  await updateOwnerMonitor(owner.id, monitorId, { name: 'Renamed', intervalSeconds: 900, isActive: false });
  assert.deepEqual(await record(initial), discarded('MONITOR_PAUSED'));
  await updateOwnerMonitor(owner.id, monitorId, { isActive: true });
  assert.equal((await record(initial)).status, 'stored');
  assert.equal((await snapshot(owner.id, monitorId)).targetRevision, 1);
  await updateOwnerMonitor(owner.id, monitorId, { targetUrl: changedUrl });
  assert.deepEqual(await record(initial), discarded('TARGET_CHANGED'));
  await updateOwnerMonitor(owner.id, monitorId, { targetUrl: originalUrl });
  const returnedToA = await snapshot(owner.id, monitorId);
  assert.equal(returnedToA.targetRevision, 3);
  assert.deepEqual(await record(initial), discarded('TARGET_CHANGED'));
  const currentCheck = (await record(returnedToA)).check;
  assert.ok((await history(monitorId)).some((item) => item.target_revision === 1));
  assert.deepEqual(await rows(`
    SELECT c.id FROM public.monitor_checks c JOIN public.monitors m
      ON m.id = c.monitor_id AND m.target_revision = c.target_revision WHERE m.id = $1
  `, [monitorId]), [{ id: currentCheck.id }]);

  stage = 'concurrent revision increments and concurrent attempts';
  await holdTransaction(async (client, track) => {
    await client.query('SELECT id FROM public.monitors WHERE id = $1 FOR UPDATE', [monitorId]);
    track(updateOwnerMonitor(owner.id, monitorId, { targetUrl: changedUrl }));
    track(updateOwnerMonitor(owner.id, monitorId, { targetUrl: 'https://9.9.9.9/health' }));
    await waitForBlocked('UPDATE public.monitors SET', 2);
  });
  const current = await snapshot(owner.id, monitorId);
  assert.equal(current.targetRevision, 5);
  const sharedId = randomUUID();
  const [duplicateOne, duplicateTwo] = await Promise.all([record(current, up, sharedId), record(current, up, sharedId)]);
  assert.deepEqual([duplicateOne.status, duplicateTwo.status].sort(), ['discarded', 'stored']);
  assert.equal((await history(monitorId)).filter(({ id }) => id === sharedId).length, 1);
  const [queued] = await holdTransaction(async (client, track) => {
    await client.query('SELECT id FROM public.monitors WHERE id = $1 FOR UPDATE', [monitorId]);
    track(record(current));
    await waitForBlocked('SELECT id, user_id AS');
    assert.equal((await record(unrelated)).status, 'stored');
  });
  assert.equal(queued.status, 'stored');

  stage = 'edit-first lock order';
  const [stale] = await holdTransaction(async (client, track) => {
    const nextUrl = current.targetUrl === changedUrl ? originalUrl : changedUrl;
    await client.query('UPDATE public.monitors SET target_url = $2, target_revision = target_revision + 1 WHERE id = $1',
      [monitorId, nextUrl]);
    track(record(current));
    await waitForBlocked('SELECT id, user_id AS');
  });
  assert.deepEqual(stale, discarded('TARGET_CHANGED'));

  stage = 'insert-first lock order and deletion contention';
  await db.query(`
    CREATE FUNCTION hold_check_fixture() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN PERFORM pg_advisory_xact_lock(210021); RETURN NEW; END; $$;
    CREATE TRIGGER hold_check BEFORE INSERT ON public.monitor_checks
      FOR EACH ROW EXECUTE FUNCTION hold_check_fixture()
  `);
  const beforeEdit = await snapshot(owner.id, monitorId);
  const [first] = await holdTransaction(async (client, track) => {
    await client.query('SELECT pg_advisory_xact_lock(210021)');
    track(record(beforeEdit));
    await waitForBlocked('INSERT INTO public.monitor_checks');
    track(updateOwnerMonitor(owner.id, monitorId, {
      targetUrl: beforeEdit.targetUrl === changedUrl ? originalUrl : changedUrl,
    }));
    await waitForBlocked('UPDATE public.monitors SET');
  });
  assert.equal(first.status, 'stored');
  assert.equal(first.check.targetRevision, beforeEdit.targetRevision);
  assert.equal((await snapshot(owner.id, monitorId)).targetRevision, beforeEdit.targetRevision + 1);
  const beforeDelete = await snapshot(owner.id, monitorId);
  const [storedBeforeDeletion, deleted] = await holdTransaction(async (client, track) => {
    await client.query('SELECT pg_advisory_xact_lock(210021)');
    track(record(beforeDelete));
    await waitForBlocked('INSERT INTO public.monitor_checks');
    track(deleteOwnerMonitor(owner.id, monitorId));
    await waitForBlocked('DELETE FROM public.monitors');
  });
  assert.equal(storedBeforeDeletion.status, 'stored');
  assert.equal(deleted, true);
  assert.deepEqual(await history(monitorId), []);
  assert.deepEqual(await record(beforeDelete), discarded('MONITOR_NOT_FOUND'));
  const toDelete = await snapshot(cascadeOwner.id, cascadeId);
  assert.equal((await record(toDelete)).status, 'stored');
  const otherHistory = await history(otherId);
  await db.query('DELETE FROM public.users WHERE id = $1', [cascadeOwner.id]);
  assert.equal(await snapshot(cascadeOwner.id, cascadeId), undefined);
  assert.deepEqual(await history(cascadeId), []);
  assert.deepEqual(await history(otherId), otherHistory);

  stage = 'injected deferred commit failure';
  await db.query(`
    CREATE FUNCTION fail_check_commit_fixture() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN RAISE EXCEPTION 'private fixture diagnostic'; END; $$;
    CREATE CONSTRAINT TRIGGER fail_check_commit AFTER INSERT ON public.monitor_checks
      DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION fail_check_commit_fixture()
  `);
  const failedAttempt = randomUUID();
  await assert.rejects(record(unrelated, up, failedAttempt), {
    code: 'MONITOR_CHECK_PERSISTENCE_FAILED', message: 'The monitor check could not be stored.',
  });
  assert.deepEqual(await history(otherId), otherHistory);
  await db.query('DROP TRIGGER fail_check_commit ON public.monitor_checks');
  assert.equal((await record(unrelated, up, failedAttempt)).status, 'stored');

  stage = 'rollback and reapplication';
  migrate('down', remaining);
  assert.deepEqual(await migrationHistory(), expected);
  const authBeforeRollback = await authData();
  const configurations = "SELECT to_jsonb(m) - 'target_revision' AS config FROM public.monitors m ORDER BY id";
  const monitorsBeforeRollback = await rows(configurations);
  migrate('down', 1);
  assert.deepEqual(await migrationHistory(), previous);
  assert.deepEqual(await rows("SELECT to_regclass('public.monitor_checks') AS checks"), [{ checks: null }]);
  assert.deepEqual(await rows(`
    SELECT 1 FROM information_schema.columns WHERE table_schema = 'public'
    AND table_name = 'monitors' AND column_name = 'target_revision'
  `), []);
  assert.deepEqual(await rows(configurations), monitorsBeforeRollback);
  assert.deepEqual(await authData(), authBeforeRollback);
  migrate('up', 1);
  assert.deepEqual(await migrationHistory(), expected);
  assert.deepEqual(await rows(configurations), monitorsBeforeRollback);
  assert.deepEqual(await authData(), authBeforeRollback);
  assert.deepEqual(await history(otherId), []);
  assert.equal((await snapshot(other.id, otherId)).targetRevision, 1);
  console.log('Live check storage passed eight migrations, schema constraints, exact history order, revision races, cascade, commit failure, rollback and reapplication.');
} catch (error) {
  console.error('Monitor check verification failed at ' + stage + ' (' + (error.code ?? error.name) + ').');
  const location = error.stack?.match(/monitor-check\.live\.js:\d+:\d+/)?.[0];
  if (location) console.error(location);
  process.exitCode = 1;
} finally {
  await closeDatabasePool();
}
