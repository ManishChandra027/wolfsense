// Run against a disposable database with all eleven migrations applied.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { env } from '../src/config/env.js';
import { closeDatabasePool, getPool } from '../src/db/index.js';
import { monitorStatsSql } from '../src/repositories/monitor-stats.repository.js';
import { signAccessToken } from '../src/utils/token.js';

const dbUrl = new URL(env.DATABASE_URL);
const database = 'wolfsense_monitor_stats_test';
assert.ok(env.NODE_ENV === 'test' && !env.MONITOR_EXECUTION_ENABLED && !env.MONITOR_SCHEDULER_ENABLED &&
  dbUrl.hostname === '127.0.0.1' && dbUrl.pathname === '/' + database && dbUrl.port && !dbUrl.search && !dbUrl.hash &&
  dbUrl.port === process.env.WOLFSENSE_STATS_TEST_PORT, 'Use the explicitly identified disposable test database.');

const { default: app } = await import('../src/app.js');
const db = getPool();
const base = '/api/v1/monitors';
const target = 'https://8.8.8.8/health';
const changed = 'https://1.1.1.1/health';
const emptyMetrics = { totalChecks: 0, upChecks: 0, downChecks: 0, unknownChecks: 0,
  averageResponseTimeMs: null, responseSampleCount: 0, uptimePercentage: null };
const sum = (series, key) => series.reduce((total, bucket) => total + bucket[key], 0);
const metricKeys = ['totalChecks', 'upChecks', 'downChecks', 'unknownChecks', 'responseSampleCount'];

async function rows(sql, params, client = db) {
  return (await client.query(sql, params)).rows;
}

async function account(label) {
  const [{ id }] = await rows(`INSERT INTO public.users (email, full_name, password_hash, email_verified_at)
    VALUES ($1, 'Statistics Fixture', 'fixture-hash', CURRENT_TIMESTAMP) RETURNING id`, [label + '@example.test']);
  const [{ id: session }] = await rows(`INSERT INTO public.auth_sessions (user_id, refresh_token_hash, expires_at)
    VALUES ($1, $2, CURRENT_TIMESTAMP + INTERVAL '1 day') RETURNING id`, [id, randomUUID().replaceAll('-', '').repeat(2)]);
  return { id, cookie: 'accessToken=' + signAccessToken(id, session) };
}

function api(method, owner, path) {
  return request(app)[method](base + path).set('Cookie', owner.cookie);
}

async function get(owner, monitorId, range = '24h') {
  const path = monitorId ? '/' + monitorId + '/stats' : '/stats';
  const response = await api('get', owner, path).query({ range }).expect(200);
  assert.equal(response.headers['cache-control'], 'no-store');
  return response.body.data;
}

async function seed(owner, name, { isActive = true, client = db } = {}) {
  const [{ id }] = await rows(`INSERT INTO public.monitors (user_id, name, target_url, is_active, next_check_at)
    VALUES ($1, $2, $3, $4, CASE WHEN $4 THEN CURRENT_TIMESTAMP END) RETURNING id`,
  [owner.id, name, target, isActive], client);
  return id;
}

async function observation(monitorId, { id = randomUUID(), revision = 1, age = '1 hour', source = 'SCHEDULED',
  outcome = 'UP', responseTime = 10, client = db } = {}) {
  let status = 200;
  let failure = null;
  if (outcome === 'UNKNOWN') {
    status = null;
    responseTime = null;
    failure = 'DNS_UNAVAILABLE';
  } else if (outcome === 'DOWN') {
    status = responseTime === null ? null : 503;
    failure = responseTime === null ? 'TIMEOUT' : 'HTTP_STATUS_ERROR';
  }
  await client.query(`INSERT INTO public.monitor_checks
    (id, monitor_id, target_revision, source, outcome, status_code, response_time_ms, duration_ms, failure_code, checked_at)
    VALUES ($1, $2, $3, $4, $5, $6, $7, 12000, $8, CURRENT_TIMESTAMP - $9::interval)`,
  [id, monitorId, revision, source, outcome, status, responseTime, failure, age]);
}

function assertSeries(data, { hours, minutes }) {
  const start = Date.parse(data.from);
  const end = Date.parse(data.to);
  const step = minutes * 60_000;
  assert.equal(end - start, hours * 3_600_000);
  const bucketTimes = data.series.map(({ bucketStart }) => Date.parse(bucketStart));
  assert.equal(bucketTimes[0], Math.floor(start / step) * step);
  assert.ok(bucketTimes.at(-1) < end && bucketTimes.at(-1) + step >= end);
  assert.ok(bucketTimes.length <= hours * 60 / minutes + 1);
  assert.ok(bucketTimes.every((entry, index) => entry === bucketTimes[0] + index * step));
  for (const key of metricKeys) assert.equal(sum(data.series, key), data.summary[key]);
}

async function profile(owner, id) {
  const executions = [];
  const indexes = new Set();
  const aggregates = new Set();
  let sharedHits = 0;
  for (let i = 0; i < 3; i += 1) {
    const [reported] = await rows('EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) ' + monitorStatsSql, [owner.id, id, 720, 360, 30]);
    const [{ Plan, 'Execution Time': ms }] = reported['QUERY PLAN'];
    executions.push(ms);
    sharedHits = Plan['Shared Hit Blocks'];
    function visit(node) {
      if (node['Index Name']) indexes.add(node['Index Name']);
      if (node['Node Type'] === 'Aggregate') aggregates.add(node.Strategy);
      for (const child of node.Plans ?? []) visit(child);
    }
    visit(Plan);
  }
  return { executionMs: executions, indexes: [...indexes], aggregates: [...aggregates], lastRunSharedBufferHits: sharedHits };
}

async function seedProfileRows(monitorId, count) {
  await db.query(`INSERT INTO public.monitor_checks
    (monitor_id, target_revision, source, outcome, status_code, response_time_ms, duration_ms, failure_code, checked_at)
    SELECT $1::uuid, 1, CASE WHEN n % 30 = 0 THEN 'MANUAL' ELSE 'SCHEDULED' END,
      CASE WHEN n % 20 = 0 THEN 'UNKNOWN' WHEN n % 20 = 1 THEN 'DOWN' ELSE 'UP' END,
      CASE WHEN n % 20 = 0 THEN NULL WHEN n % 20 = 1 THEN 503 ELSE 200 END,
      CASE WHEN n % 20 = 0 THEN NULL ELSE n % 300 END, 350,
      CASE WHEN n % 20 = 0 THEN 'DNS_UNAVAILABLE' WHEN n % 20 = 1 THEN 'HTTP_STATUS_ERROR' END,
      CURRENT_TIMESTAMP - n * INTERVAL '1 minute'
    FROM generate_series(1, $2::integer) AS n`, [monitorId, count]);
}

let stage = 'disposable database guard';
try {
  const [identity] = await rows(`SELECT current_database() AS name, inet_server_port() AS port,
    (SELECT count(*)::int FROM public.pgmigrations) AS migrations,
    NOT EXISTS (SELECT 1 FROM public.users) AND NOT EXISTS (SELECT 1 FROM public.monitors)
      AND NOT EXISTS (SELECT 1 FROM public.monitor_checks) AS empty`);
  assert.deepEqual(identity, { name: database, port: Number(dbUrl.port), migrations: 15, empty: true });

  stage = 'weighted current-revision statistics and owner isolation';
  const owner = await account('owner');
  const other = await account('other');
  const empty = await get(owner);
  assertSeries(empty, { hours: 24, minutes: 15 });
  assert.deepEqual(empty.monitors, []);
  assert.equal(empty.summary.totalMonitors, 0);
  const up = await seed(owner, 'Mostly healthy');
  const down = await seed(owner, 'Unsuccessful HTTP response');
  const unknown = await seed(owner, 'DNS unavailable');
  const pending = await seed(owner, 'No observations');
  const paused = await seed(owner, 'Paused monitor', { isActive: false });
  const historic = await seed(owner, 'Outside selected window');
  const expired = await seed(owner, 'Outside retention horizon');
  const foreign = await seed(other, 'Other account');
  for (const [i, latency] of [0, 20, 20, 20].entries()) {
    await observation(up, { responseTime: latency, source: i < 2 ? 'MANUAL' : 'SCHEDULED' });
  }
  // Keep an exact timestamp tie so the larger UUID determines the latest observation.
  const tie = await db.connect();
  try {
    await tie.query('BEGIN');
    await observation(down, { client: tie, id: '00000000-0000-4000-8000-000000000001', source: 'MANUAL', outcome: 'UNKNOWN' });
    await observation(down, { client: tie, id: '00000000-0000-4000-8000-000000000002', outcome: 'DOWN', responseTime: 190 });
    await tie.query('COMMIT');
  } finally { tie.release(); }
  await observation(unknown, { outcome: 'UNKNOWN' });
  await observation(paused, { outcome: 'DOWN', responseTime: null, source: 'MANUAL' });
  await observation(historic, { age: '48 hours' });
  await observation(expired, { age: '721 hours' });
  await observation(foreign, { responseTime: 999 });

  const dashboard = await get(owner);
  assert.deepEqual(dashboard.summary, {
    totalMonitors: 7, activeMonitors: 6, pausedMonitors: 1, upMonitors: 1, downMonitors: 1, unknownMonitors: 1, pendingMonitors: 3,
    totalChecks: 8, upChecks: 4, downChecks: 2, unknownChecks: 2, manualChecks: 4, scheduledChecks: 4,
    uptimePercentage: 66.67, averageResponseTimeMs: 50, responseSampleCount: 5,
  });
  assertSeries(dashboard, { hours: 24, minutes: 15 });
  assert.ok(dashboard.series.some((bucket) => bucket.totalChecks === 0 && bucket.uptimePercentage === null));
  const outside = dashboard.monitors.find((monitor) => monitor.id === historic);
  assert.equal(outside.latestOutcome, null);
  assert.equal(outside.latestCheckAt, null);
  assert.equal(outside.totalChecks, 0);
  assert.deepEqual(outside.recentChecks, []);
  const retained = (await get(owner, historic)).monitor;
  assert.equal(retained.latestOutcome, 'UP');
  assert.deepEqual(retained.recentChecks, []);
  assert.ok(dashboard.monitors.some((monitor) => monitor.id === expired && monitor.latestOutcome === null));
  assert.deepEqual(dashboard.monitors.find((m) => m.id === expired).recentChecks, []);
  assert.deepEqual(dashboard.monitors.find((m) => m.id === down).recentChecks.map((c) => c.outcome), ['UNKNOWN', 'DOWN']);
  assert.ok(dashboard.monitors.every((m) => m.endpoint === '8.8.8.8/health' && m.recentChecks.length <= 8));
  assert.ok(dashboard.monitors.every((monitor) => monitor.id !== foreign));
  assert.equal((await get(other)).summary.averageResponseTimeMs, 999);
  assert.equal((await api('get', owner, '/' + foreign + '/stats').expect(404)).body.code, 'MONITOR_NOT_FOUND');
  const details = await get(owner, down);
  assert.equal(details.summary.uptimePercentage, 0);
  assert.equal(details.monitor.latestOutcome, 'DOWN');
  assert.equal(details.monitor.latestStatusCode, 503);
  assert.equal(details.monitor.latestResponseTimeMs, 190);
  assert.equal(details.monitor.latestFailureCode, 'HTTP_STATUS_ERROR');
  await api('patch', owner, '/' + down).set('X-CSRF-Protection', '1')
    .send({ name: 'Renamed during setup', intervalSeconds: 60, isActive: false }).expect(200);
  const afterPause = await get(owner);
  assert.equal(afterPause.summary.pausedMonitors, 2);
  assert.equal(afterPause.summary.downMonitors, 0);
  assert.equal(afterPause.summary.totalChecks, dashboard.summary.totalChecks);
  assert.deepEqual((await get(owner, down)).summary, details.summary);
  await api('patch', owner, '/' + down).set('X-CSRF-Protection', '1').send({ isActive: true }).expect(200);
  assert.equal((await get(owner, up)).summary.uptimePercentage, 100);
  assert.equal((await get(owner, unknown)).summary.averageResponseTimeMs, null);
  const noData = await get(owner, pending);
  assert.deepEqual(noData.summary, { ...emptyMetrics, scheduledChecks: 0, manualChecks: 0 });
  assert.equal(noData.monitor.latestCheckAt, null);
  assertSeries(await get(owner, undefined, '1h'), { hours: 1, minutes: 1 });
  const week = await get(owner, undefined, '7d');
  assertSeries(week, { hours: 168, minutes: 60 });
  const included = week.monitors.find((monitor) => monitor.id === historic);
  assert.equal(included.upChecks, 1);
  assert.equal(included.latestOutcome, 'UP');
  assert.equal(included.recentChecks.length, 1);
  assertSeries(await get(owner, undefined, '30d'), { hours: 720, minutes: 360 });

  stage = 'exact half-open database time boundaries in a non-UTC session';
  const boundary = await db.connect();
  try {
    await boundary.query('BEGIN');
    await boundary.query("SET LOCAL TIME ZONE 'Asia/Kathmandu'");
    const boundaryMonitor = await seed(owner, 'Boundary fixture', { client: boundary });
    for (const [age, latency] of [['24 hours 0.000001 seconds', 701], ['24 hours', 0], ['0.000001 seconds', 40], ['0 seconds', 901]]) {
      await observation(boundaryMonitor, { client: boundary, age, responseTime: latency });
    }
    const [window] = await rows(monitorStatsSql, [owner.id, boundaryMonitor, 24, 15, 30], boundary);
    assert.equal(window.summary.totalChecks, 2);
    assert.equal(window.summary.averageResponseTimeMs, 20);
    const [overview] = await rows(monitorStatsSql, [owner.id, null, 24, 15, 30], boundary);
    const card = overview.monitors.find((monitor) => monitor.id === boundaryMonitor);
    assert.deepEqual(card.recentChecks.map((check) => check.responseTimeMs), [0, 40]);
    assert.equal(window.monitors[0].latestResponseTimeMs, 40);
    assert.equal(window.series.reduce((count, bucket) => count + (bucket.metrics?.totalChecks ?? 0), 0), 2);
    assert.ok(window.series.every(({ bucketStart }) => /:(00|15|30|45):00\.000000Z$/.test(bucketStart)));
    assert.equal(Date.parse(window.to) - Date.parse(window.from), 24 * 3_600_000);
  } finally {
    try { await boundary.query('ROLLBACK'); } finally { boundary.release(); }
  }

  stage = 'concurrent edits and inserts, returning to an old URL and cascade deletion';
  const edit = await db.connect();
  try {
    await edit.query('BEGIN');
    await edit.query('UPDATE public.monitors SET target_url = $2, target_revision = 2 WHERE id = $1', [up, changed]);
    await observation(up, { client: edit, revision: 2, outcome: 'DOWN', responseTime: null });
    const before = await get(owner, up);
    assert.equal(before.summary.upChecks, 4);
    assert.equal(before.monitor.latestOutcome, 'UP');
    assertSeries(before, { hours: 24, minutes: 15 });
    await edit.query('COMMIT');
  } finally { edit.release(); }
  const after = await get(owner, up);
  assert.equal(after.summary.totalChecks, 1);
  assert.equal(after.summary.uptimePercentage, 0);
  assert.equal(after.monitor.latestOutcome, 'DOWN');
  assertSeries(after, { hours: 24, minutes: 15 });
  await api('patch', owner, '/' + up).set('X-CSRF-Protection', '1').send({ targetUrl: target }).expect(200);
  const returned = await get(owner, up);
  assert.equal(returned.summary.totalChecks, 0);
  assert.equal(returned.monitor.latestOutcome, null);
  assert.equal((await rows('SELECT count(*)::int AS n FROM public.monitor_checks WHERE monitor_id = $1', [up]))[0].n, 5);
  await api('delete', owner, '/' + paused).set('X-CSRF-Protection', '1').expect(200);
  const deleted = await get(owner);
  assert.equal(deleted.summary.pausedMonitors, 0);
  assert.equal(deleted.summary.totalChecks, 3);

  stage = 'representative EXPLAIN ANALYZE measurements';
  const profileOwner = await account('profile');
  const profileIds = [];
  const perMonitor = 10_080;
  for (let i = 0; i < 20; i += 1) {
    const id = await seed(profileOwner, 'Profiling monitor ' + i);
    profileIds.push(id);
    await seedProfileRows(id, perMonitor);
  }
  for (let i = 0; i < 2; i += 1) await seedProfileRows(await seed(other, 'Other profiling monitor ' + i), perMonitor);
  await db.query('ANALYZE public.monitors, public.monitor_checks');
  const accountPlan = await profile(profileOwner, null);
  const monitorPlan = await profile(profileOwner, profileIds[0]);
  const profiled = await get(profileOwner, undefined, '30d');
  assert.equal(profiled.summary.totalChecks, perMonitor * 20);
  for (const card of profiled.monitors) {
    assert.equal(card.recentChecks.length, 8);
    assert.equal(card.upChecks + card.downChecks + card.unknownChecks, perMonitor);
  }
  const detailChecks = (await get(profileOwner, profileIds[0], '30d')).monitor.recentChecks;
  assert.equal(detailChecks.length, 60);
  assert.deepEqual(detailChecks.slice(-8), profiled.monitors.find((m) => m.id === profileIds[0]).recentChecks);
  assertSeries(profiled, { hours: 720, minutes: 360 });
  console.log(JSON.stringify({ ownerMonitors: 20, ownerChecks: perMonitor * 20, profiledMonitorChecks: perMonitor,
    otherBulkChecks: perMonitor * 2, range: '30d', accountPlan, monitorPlan }));
  console.log('Live statistics passed ownership, weighted metrics, UTC boundaries, revision changes, pause/delete behavior and consistent concurrent reads.');
} catch (error) {
  console.error('Statistics verification failed at ' + stage + ' (' + (error.code ?? error.name) + ').');
  const detail = error.stack?.match(/monitor-stats\.live\.js:\d+:\d+/)?.[0];
  if (detail) console.error(detail);
  process.exitCode = 1;
} finally {
  await closeDatabasePool();
}
