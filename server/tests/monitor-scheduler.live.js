// Use a fresh disposable database. Every scheduled engine call uses an in-process fixture.
import assert from 'node:assert/strict';
import { fork, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { registerHooks } from 'node:module';
import { createServer } from 'node:net';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import request from 'supertest';
import { env } from '../src/config/env.js';
import { closeDatabasePool, getPool } from '../src/db/index.js';
import { deleteExpiredMonitorChecks } from '../src/repositories/monitor-check.repository.js';
import { listDueMonitorIds, reserveDueMonitor, updateOwnerMonitor } from '../src/repositories/monitor.repository.js';
import { signAccessToken } from '../src/utils/token.js';

// The scheduler fixture creates multiple independent race candidates for one owner.
env.MAX_MONITORS_PER_USER = 20;
const name = 'wolfsense_monitor_scheduler_test';
const dbUrl = new URL(env.DATABASE_URL);
const childFixture = process.argv.includes('--server-fixture');
assert.ok(env.NODE_ENV === 'test' && env.MONITOR_EXECUTION_ENABLED && (env.MONITOR_SCHEDULER_ENABLED || childFixture) &&
  dbUrl.hostname === '127.0.0.1' && dbUrl.pathname === '/' + name && dbUrl.port && !dbUrl.search && !dbUrl.hash &&
  dbUrl.port === process.env.WOLFSENSE_SCHEDULER_TEST_PORT, 'Use the explicitly identified enabled disposable test database.');

const observation = () => ({
  outcome: 'UP', statusCode: 200, responseTimeMs: 5, durationMs: 5, failureCode: null,
  checkedAt: new Date().toISOString(),
});
const fixture = 'data:text/javascript,' + encodeURIComponent(
  'export const checkMonitorTarget = (...args) => globalThis.wolfSenseSchedulerFixture(...args);',
);
const hooks = registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === './health-check.service.js' && /\/(monitor-scheduler|manual-check)\.service\.js$/.test(context.parentURL ?? '')) {
      return { url: fixture, shortCircuit: true };
    }
    return nextResolve(specifier, context);
  },
});

if (childFixture) {
  globalThis.wolfSenseSchedulerFixture = async (url, { signal }) => {
    process.send({ type: 'engine' });
    if (!url.endsWith('/shutdown')) return observation();
    return new Promise((resolve) => signal.addEventListener('abort', () => {
      process.send({ type: 'cancelled' });
      resolve({ ...observation(), outcome: 'UNKNOWN', failureCode: 'CHECK_CANCELLED', statusCode: null, responseTimeMs: null });
    }, { once: true }));
  };
  await import('../src/server.js');
  hooks.deregister();
  process.on('message', (message) => {
    if (message === 'stop') process.emit('SIGTERM', 'SIGTERM');
  });
  process.channel.unref();
} else {
  await verify();
}

async function verify() {
  const { default: app } = await import('../src/app.js');
  const { startMonitorScheduler, stopMonitorScheduler } = await import('../src/services/monitor-scheduler.service.js');
  const { executingMonitorIds } = await import('../src/services/monitor-execution.service.js');
  hooks.deregister();
  const db = getPool();
  const serverDir = fileURLToPath(new URL('../', import.meta.url));
  const cli = fileURLToPath(import.meta.resolve('node-pg-migrate/bin/node-pg-migrate'));
  const calls = [];
  const waits = new Map();
  const children = new Set();
  const main = 'https://8.8.8.8/';
  let stage = 'disposable database guard';
  globalThis.wolfSenseSchedulerFixture = async (url) => {
    calls.push(url);
    return waits.get(url)?.promise ?? observation();
  };

  async function rows(sql, params) {
    return (await db.query(sql, params)).rows;
  }

  function migrate(direction, count) {
    const result = spawnSync(process.execPath, [
      cli, direction, String(count), '--config-file', 'migrate.config.mjs', '--single-transaction', '--lock',
    ], { cwd: serverDir, timeout: 30_000, stdio: 'ignore' });
    assert.equal(result.status, 0, 'Migration ' + direction + ' failed.');
  }

  async function until(predicate, description) {
    for (let tries = 0; tries < 150; tries += 1) {
      if (await predicate()) return;
      await delay(30);
    }
    assert.fail(description);
  }

  async function seed(owner, label, options = {}) {
    const { id = randomUUID(), active = true, schedule = null, legacy = false } = options;
    if (legacy) {
      await db.query(`INSERT INTO public.monitors (id, user_id, name, target_url, is_active, interval_seconds)
        VALUES ($1, $2, $3, $4, $5, 60)`, [id, owner, label, main + label, active]);
    } else {
      await db.query(`INSERT INTO public.monitors (id, user_id, name, target_url, is_active, interval_seconds, next_check_at)
        VALUES ($1, $2, $3, $4, $5, 60, $6)`, [id, owner, label, main + label, active, schedule]);
    }
    return { id, url: main + label };
  }

  const config = async ({ id }) => (await rows(`SELECT target_revision AS revision, next_check_at::text AS next,
    updated_at::text AS updated, next_check_at <= clock_timestamp() AS due,
    EXTRACT(EPOCH FROM next_check_at - clock_timestamp())::int AS seconds FROM public.monitors WHERE id = $1`, [id]))[0];
  const history = ({ id }) => rows('SELECT source, target_revision FROM public.monitor_checks WHERE monitor_id = $1', [id]);
  const dueSoon = ({ id }) => db.query("UPDATE public.monitors SET next_check_at = clock_timestamp() - INTERVAL '5 days' WHERE id = $1", [id]);
  const park = () => db.query("UPDATE public.monitors SET next_check_at = clock_timestamp() + INTERVAL '1 day' WHERE is_active");

  async function startServer({ automatic = true } = {}) {
    const portProbe = createServer().listen(0, '127.0.0.1');
    await once(portProbe, 'listening');
    const { port } = portProbe.address();
    await new Promise((resolve) => portProbe.close(resolve));
    const child = fork(fileURLToPath(import.meta.url), ['--server-fixture'], {
      cwd: serverDir, env: { ...process.env, PORT: String(port), MONITOR_SCHEDULER_ENABLED: String(automatic) },
      stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
    });
    children.add(child);
    const messages = [];
    child.on('message', (message) => messages.push(message.type));
    const exit = once(child, 'exit');
    await until(async () => {
      try {
        const response = await fetch('http://127.0.0.1:' + port + '/api/v1/health', { signal: AbortSignal.timeout(200) });
        await response.text();
        return response.ok;
      } catch {
        return false;
      }
    }, 'The child HTTP server did not listen.');
    return { child, messages, exit, port };
  }

  async function stopServer({ child, exit }) {
    child.send('stop');
    const [code, signal] = await Promise.race([exit, delay(12_000, null, { ref: false })]);
    assert.deepEqual([code, signal], [0, null]);
    children.delete(child);
  }

  try {
    const [identity] = await rows(`SELECT current_database() AS name, inet_server_port() AS port,
      NOT EXISTS (SELECT 1 FROM pg_catalog.pg_tables WHERE schemaname = 'public') AS empty`);
    assert.deepEqual(identity, { name, port: Number(dbUrl.port), empty: true });
    migrate('up', 8);

    stage = 'seed and apply scheduler migration';
    const [{ id: owner }, { id: unverified }] = await rows(`INSERT INTO public.users
      (email, full_name, password_hash, email_verified_at)
      VALUES ('verified@example.test', 'Verified Fixture', 'fixture-hash', clock_timestamp()),
        ('unverified@example.test', 'Unverified Fixture', 'fixture-hash', NULL) RETURNING id`);
    const [{ id: session }] = await rows(`INSERT INTO public.auth_sessions (user_id, refresh_token_hash, expires_at)
      VALUES ($1, $2, clock_timestamp() + INTERVAL '1 day') RETURNING id`, [owner, 'a'.repeat(64)]);
    const active = await seed(owner, 'initial', { legacy: true });
    const paused = await seed(owner, 'paused', { legacy: true, active: false });
    migrate('up', 1);
    assert.equal((await rows('SELECT count(*)::int AS n FROM public.pgmigrations'))[0].n, 9);
    migrate('up', 6);
    assert.equal((await config(active)).due, true);
    assert.equal((await config(paused)).next, null);
    const [{ indexdef: dueIndex }, { indexdef: retentionIndex }] = await rows(`SELECT indexdef FROM pg_indexes
      WHERE indexname IN ('monitors_next_check_idx','monitor_checks_expiration_idx')
      ORDER BY indexname DESC`);
    assert.match(dueIndex, /\(next_check_at, id\) WHERE \(is_active = true\)/);
    assert.match(retentionIndex, /\(checked_at, id\)$/);
    for (const sql of [
      'UPDATE public.monitors SET next_check_at = NULL WHERE id = $1',
      "UPDATE public.monitors SET next_check_at = 'infinity' WHERE id = $1",
      'UPDATE public.monitors SET is_active = false WHERE id = $1',
    ]) {
      await assert.rejects(db.query(sql, [active.id]), { code: '23514', constraint: 'monitors_active_schedule_check' });
    }

    stage = 'ordered due candidates and atomic reservation';
    const past = '2020-01-01T00:00:00Z';
    const future = '2090-01-01T00:00:00Z';
    const lower = await seed(owner, 'lower', { schedule: past, id: '00000000-0000-4000-8000-000000000001' });
    const higher = await seed(owner, 'higher', { schedule: past, id: '00000000-0000-4000-8000-000000000002' });
    const futureItem = await seed(owner, 'future', { schedule: future });
    const unverifiedItem = await seed(unverified, 'unverified', { schedule: past });
    await db.query('UPDATE app_settings SET monitoring_enabled = false');
    assert.deepEqual(await listDueMonitorIds(2, []), []);
    assert.equal(await reserveDueMonitor(lower.id), undefined);
    await db.query('UPDATE app_settings SET monitoring_enabled = true');
    assert.deepEqual(await listDueMonitorIds(2, []), [lower.id, higher.id]);
    assert.deepEqual(await listDueMonitorIds(20, [lower.id]), [higher.id, active.id]);
    for (const excluded of [paused, futureItem, unverifiedItem]) assert.equal(await reserveDueMonitor(excluded.id), undefined);
    const before = await config(lower);
    const reservationStart = performance.now();
    const reserved = await Promise.all([reserveDueMonitor(lower.id), reserveDueMonitor(lower.id)]);
    const reservationMs = performance.now() - reservationStart;
    assert.equal(reserved.filter(Boolean).length, 1);
    assert.equal(reserved.find(Boolean).targetUrl, lower.url);
    assert.equal((await config(lower)).updated, before.updated);
    assert.ok((await config(lower)).seconds >= 55);
    assert.equal(await reserveDueMonitor(lower.id), undefined);

    stage = 'atomic schedule changes and manual compatibility';
    const saved = await config(futureItem);
    await updateOwnerMonitor(owner, futureItem.id, { name: 'Renamed', isActive: true, targetUrl: futureItem.url, intervalSeconds: 60 });
    assert.equal((await config(futureItem)).next, saved.next);
    await updateOwnerMonitor(owner, futureItem.id, { intervalSeconds: 300 });
    assert.ok((await config(futureItem)).seconds >= 295);
    await updateOwnerMonitor(owner, futureItem.id, { isActive: false, targetUrl: main + 'other', intervalSeconds: 900 });
    assert.equal((await config(futureItem)).next, null);
    assert.equal((await config(futureItem)).revision, 2);
    await updateOwnerMonitor(owner, futureItem.id, { intervalSeconds: 300 });
    assert.equal((await config(futureItem)).next, null);
    await updateOwnerMonitor(owner, futureItem.id, { isActive: true, intervalSeconds: 60 });
    assert.equal((await config(futureItem)).due, true);
    await updateOwnerMonitor(owner, futureItem.id, { targetUrl: futureItem.url, intervalSeconds: 1800 });
    assert.equal((await config(futureItem)).due, true);
    assert.equal((await config(futureItem)).revision, 3);
    const auth = 'accessToken=' + signAccessToken(owner, session);
    const check = (id) => request(app).post('/api/v1/monitors/' + id + '/checks')
      .set('Cookie', auth).set('X-CSRF-Protection', '1').send({ attemptId: randomUUID() });
    const created = await request(app).post('/api/v1/monitors').set('Cookie', auth).set('X-CSRF-Protection', '1')
      .send({ name: 'Immediately eligible', targetUrl: main + 'created' }).expect(201);
    assert.equal((await config(created.body.data.monitor)).due, true);
    assert.equal(Object.hasOwn(created.body.data.monitor, 'nextCheckAt'), false);
    const manualSchedule = (await config(futureItem)).next;
    await check(futureItem.id).expect(201);
    assert.equal((await config(futureItem)).next, manualSchedule);

    stage = 'scheduler persistence, target revisions, deletion, and shared guards';
    await park();
    const stale = await seed(owner, 'stale', { schedule: past });
    const good = await seed(owner, 'good', { schedule: past });
    const removed = await seed(owner, 'removed', { schedule: past });
    const pausing = await seed(owner, 'pausing', { schedule: past });
    const pendingItems = [stale, good, removed, pausing];
    for (const item of pendingItems) waits.set(item.url, Promise.withResolvers());
    await db.query(`INSERT INTO public.monitor_checks
      (monitor_id, target_revision, source, outcome, status_code, response_time_ms, duration_ms, checked_at)
      VALUES ($1, 1, 'MANUAL', 'UP', 200, 1, 1, clock_timestamp() - INTERVAL '31 days')`, [good.id]);
    startMonitorScheduler();
    await until(() => pendingItems.every((item) => calls.includes(item.url)), 'Independent scheduled checks did not start.');
    assert.deepEqual(await history(good), []);
    const conflict = await check(good.id).expect(409);
    assert.equal(conflict.body.code, 'MONITOR_CHECK_IN_PROGRESS');
    await updateOwnerMonitor(owner, stale.id, { targetUrl: main + 'new-revision' });
    await updateOwnerMonitor(owner, pausing.id, { isActive: false });
    await db.query('DELETE FROM public.monitors WHERE id = $1', [removed.id]);
    for (const wait of waits.values()) wait.resolve(observation());
    await until(() => executingMonitorIds().length === 0, 'Scheduled work did not settle.');
    await stopMonitorScheduler();
    assert.deepEqual(await history(good), [{ source: 'SCHEDULED', target_revision: 1 }]);
    assert.deepEqual(await history(stale), []);
    assert.deepEqual(await history(removed), []);
    assert.deepEqual(await history(pausing), []);
    assert.equal((await config(pausing)).next, null);
    assert.ok((await config(good)).seconds >= 50);

    stage = 'retention cutoff, bounded batches and cascade contention';
    await db.query(`INSERT INTO public.monitor_checks
      (monitor_id, target_revision, source, outcome, status_code, response_time_ms, duration_ms, checked_at)
      SELECT $1, 1 + (n % 2), CASE WHEN n % 2 = 0 THEN 'MANUAL' ELSE 'SCHEDULED' END,
        'UP', 200, 1, 1, clock_timestamp() - INTERVAL '31 days' FROM generate_series(1,1002) n`, [good.id]);
    const cleanupStart = performance.now();
    assert.equal(await deleteExpiredMonitorChecks(30, 1000), 1000);
    const cleanupMs = performance.now() - cleanupStart;
    assert.equal((await history(good)).length, 3);
    assert.equal(await deleteExpiredMonitorChecks(30, 1000), 2);
    assert.deepEqual(await history(good), [{ source: 'SCHEDULED', target_revision: 1 }]);
    await db.query(`INSERT INTO public.monitor_checks
      (monitor_id, target_revision, source, outcome, status_code, response_time_ms, duration_ms, checked_at)
      VALUES ($1, 1, 'SCHEDULED', 'UP', 200, 1, 1, clock_timestamp() - INTERVAL '31 days')`, [stale.id]);
    await Promise.all([deleteExpiredMonitorChecks(30, 1000), db.query('DELETE FROM public.monitors WHERE id = $1', [stale.id])]);
    assert.deepEqual(await history(stale), []);

    stage = 'actual server startup, persisted restart, and shutdown cancellation';
    await park();
    const childMonitor = await seed(owner, 'child', { schedule: past });
    const firstServer = await startServer();
    await until(async () => (await history(childMonitor)).length === 1, 'Child scheduler did not persist a result.');
    await stopServer(firstServer);
    assert.equal(firstServer.messages.filter((message) => message === 'engine').length, 1);
    const next = (await config(childMonitor)).next;
    const restart = await seed(owner, 'shutdown', { schedule: past });
    const secondServer = await startServer();
    await until(() => secondServer.messages.includes('engine'), 'Restarted scheduler did not dispatch due work.');
    await stopServer(secondServer);
    assert.deepEqual(secondServer.messages, ['engine', 'cancelled']);
    assert.equal((await config(childMonitor)).next, next);
    assert.deepEqual(await history(restart), []);

    stage = 'manual-only server cleans expired observations and keeps scheduled dispatch disabled';
    const manualOnly = await seed(owner, 'manual-only', { schedule: past });
    await db.query(`INSERT INTO public.monitor_checks
      (monitor_id, target_revision, source, outcome, status_code, response_time_ms, duration_ms, checked_at)
      VALUES ($1, 1, 'MANUAL', 'UP', 200, 1, 1, clock_timestamp() - INTERVAL '31 days')`, [manualOnly.id]);
    const manualServer = await startServer({ automatic: false });
    await until(async () => (await history(manualOnly)).length === 0, 'Manual-only cleanup did not remove the expired sample.');
    const checked = await fetch('http://127.0.0.1:' + manualServer.port + '/api/v1/monitors/' + manualOnly.id + '/checks', {
      method: 'POST', headers: { Cookie: auth, 'X-CSRF-Protection': '1', 'Content-Type': 'application/json' },
      body: JSON.stringify({ attemptId: randomUUID() }),
    });
    assert.equal(checked.status, 201);
    await checked.text();
    await stopServer(manualServer);
    assert.deepEqual(await history(manualOnly), [{ source: 'MANUAL', target_revision: 1 }]);
    assert.deepEqual(manualServer.messages, ['engine']);
    console.log('Scheduler round trips: two concurrent reservations ' + reservationMs.toFixed(2) +
      ' ms, deletion of a 1,000-row batch ' + cleanupMs.toFixed(2) + ' ms.');

    stage = 'scheduler rollback and reapplication preservation';
    const snapshot = () => rows(`SELECT to_jsonb(m) - 'next_check_at' - 'paused_by_admin' AS config FROM public.monitors m ORDER BY id`);
    const savedConfigs = await snapshot();
    const savedChecks = await rows('SELECT * FROM public.monitor_checks ORDER BY id');
    const savedAuth = await rows('SELECT id, user_id FROM public.auth_sessions ORDER BY id');
    const savedUsers = await rows('SELECT id, email, email_verified_at FROM public.users ORDER BY id');
    migrate('down', 7);
    assert.deepEqual(await snapshot(), savedConfigs);
    assert.deepEqual(await rows('SELECT * FROM public.monitor_checks ORDER BY id'), savedChecks);
    assert.deepEqual(await rows('SELECT id, user_id FROM public.auth_sessions ORDER BY id'), savedAuth);
    assert.deepEqual(await rows('SELECT id, email, email_verified_at FROM public.users ORDER BY id'), savedUsers);
    await assert.rejects(db.query('SELECT next_check_at FROM public.monitors'), { code: '42703' });
    assert.deepEqual(await rows(`SELECT indexname FROM pg_indexes
      WHERE indexname IN ('monitors_next_check_idx', 'monitor_checks_expiration_idx')`), []);
    migrate('up', 7);
    assert.deepEqual(await snapshot(), savedConfigs);
    assert.deepEqual(await rows('SELECT * FROM public.monitor_checks ORDER BY id'), savedChecks);
    assert.deepEqual(await rows('SELECT id, user_id FROM public.auth_sessions ORDER BY id'), savedAuth);
    assert.deepEqual(await rows('SELECT id, email, email_verified_at FROM public.users ORDER BY id'), savedUsers);
    assert.equal((await config(paused)).next, null);
    console.log('Live scheduler passed fifteen migrations, schedule lifecycle, atomic reservation, shared guards, retention, server restart and shutdown, rollback and reapplication.');
  } catch (error) {
    console.error('Scheduler verification failed at ' + stage + ' (' + (error.code ?? error.name) + ').');
    const location = error.stack?.match(/monitor-scheduler\.live\.js:\d+:\d+/)?.[0];
    if (location) console.error(location);
    process.exitCode = 1;
  } finally {
    for (const wait of waits.values()) wait.resolve(observation());
    await stopMonitorScheduler();
    for (const child of children) {
      if (child.exitCode === null && child.signalCode === null) {
        const exited = once(child, 'exit');
        child.kill();
        await exited;
      }
    }
    await closeDatabasePool();
  }
}
