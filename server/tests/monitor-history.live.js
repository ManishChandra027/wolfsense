// Use a fresh migrated disposable database. Manual execution uses a deterministic fixture.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { registerHooks } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import request from 'supertest';
import { env } from '../src/config/env.js';
import { closeDatabasePool, getPool } from '../src/db/index.js';
import { monitorHistoryQuery } from '../src/repositories/monitor-check.repository.js';
import { signAccessToken } from '../src/utils/token.js';

const databaseName = 'wolfsense_history_test';
const target = new URL(env.DATABASE_URL);
assert.ok(env.NODE_ENV === 'test' && env.MONITOR_EXECUTION_ENABLED && !env.MONITOR_SCHEDULER_ENABLED &&
  target.hostname === '127.0.0.1' && target.pathname === '/' + databaseName && target.port &&
  target.port === process.env.WOLFSENSE_HISTORY_TEST_PORT && !target.search && !target.hash,
'Use the explicitly identified disposable history database.');
const injectedEngine = 'data:text/javascript,' + encodeURIComponent(`
  export async function checkMonitorTarget() {
    return { outcome: 'DOWN', statusCode: 503, responseTimeMs: 0, durationMs: 1,
      failureCode: 'HTTP_STATUS_ERROR', checkedAt: new Date().toISOString() };
  }
`);
const hooks = registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === './health-check.service.js' && context.parentURL?.endsWith('/services/manual-check.service.js')) {
      return { url: injectedEngine, shortCircuit: true };
    }
    return nextResolve(specifier, context);
  },
});
const { default: app } = await import('../src/app.js');
hooks.deregister();

const db = getPool();
const origin = 'http://127.0.0.1:5173';
const apiPath = (id) => '/api/v1/monitors/' + id;
const mockId = (n) => '00000000-0000-4000-8000-' + String(n).padStart(12, '0');
let stage = 'database identity';

async function account(label) {
  const { rows: [{ id }] } = await db.query(`INSERT INTO public.users (email, full_name, password_hash, email_verified_at)
    VALUES ($1, $2, 'fixture-hash', now()) RETURNING id`, [label.toLowerCase() + '@example.test', label]);
  const { rows: [{ id: session }] } = await db.query(`INSERT INTO public.auth_sessions (user_id, refresh_token_hash, expires_at)
    VALUES ($1, $2, now() + interval '1 day') RETURNING id`, [id, randomUUID().replaceAll('-', '').repeat(2)]);
  return { id, token: signAccessToken(id, session) };
}

async function monitor(owner, name, revision = 1) {
  const { rows: [{ id }] } = await db.query(`INSERT INTO public.monitors
    (user_id, name, target_url, is_active, next_check_at, target_revision)
    VALUES ($1, $2, 'https://8.8.8.8/health', true, now(), $3) RETURNING id`, [owner.id, name, revision]);
  return id;
}

async function sample(client, monitorId, id, age, revision, source = 'SCHEDULED', outcome = 'UP') {
  const [status, latency, failure] = {
    UP: [200, 0, null], DOWN: [null, null, 'TIMEOUT'], UNKNOWN: [null, null, 'DNS_UNAVAILABLE'],
  }[outcome];
  await client.query(`INSERT INTO public.monitor_checks
    (id, monitor_id, target_revision, source, outcome, status_code, response_time_ms, duration_ms, failure_code, checked_at)
    VALUES ($1, $2, $3, $4, $5, $6, $7, 2, $8, date_trunc('minute', statement_timestamp()) - $9::interval)`,
  [id, monitorId, revision, source, outcome, status, latency, failure, age]);
}

function history(owner, id, params) {
  return request(app).get(apiPath(id) + '/checks').set('Cookie', 'accessToken=' + owner.token).query(params);
}

function changeTarget(owner, id, targetUrl) {
  return request(app).patch(apiPath(id)).set({ Cookie: 'accessToken=' + owner.token, Origin: origin, 'X-CSRF-Protection': '1' })
    .send({ targetUrl }).expect(200);
}

async function plan(owner, id, revision, cursor) {
  const { text, values } = monitorHistoryQuery(owner.id, id, { range: '30d', revision, limit: 20, cursor });
  const { rows } = await db.query('EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) ' + text, values);
  const [result] = rows[0]['QUERY PLAN'];
  const indexes = [];
  function visit(node) {
    if (node['Index Name']) indexes.push(node['Index Name']);
    for (const child of node.Plans ?? []) visit(child);
  }
  visit(result.Plan);
  assert.ok(indexes.includes(revision === 'current' ? 'monitor_checks_current_target_idx' : 'monitor_checks_history_idx'));
  console.log(revision + (cursor ? ' deep page' : ' first page') + ' history plan: ' + result['Execution Time'] + ' ms; ' + indexes.join(', '));
}

async function verifyBrowser(owner, foreign, id) {
  const { chromium } = await import(pathToFileURL(process.env.WOLFSENSE_BROWSER_MODULE).href);
  const { createServer } = await import('../../client/node_modules/vite/dist/node/index.js');
  const server = app.listen(0, '127.0.0.1');
  let vite, browser;
  try {
    await once(server, 'listening');
    vite = await createServer({
      root: fileURLToPath(new URL('../../client/', import.meta.url)), logLevel: 'error',
      server: { host: '127.0.0.1', port: 0, strictPort: true,
        proxy: { '^/api(?:/|\\?|$)': { target: 'http://127.0.0.1:' + server.address().port } } },
    });
    await vite.listen();
    const base = 'http://127.0.0.1:' + vite.httpServer.address().port;
    env.AUTH_TRUSTED_ORIGINS.push(base);
    browser = await chromium.launch({ executablePath: process.env.WOLFSENSE_BROWSER_EXECUTABLE });
    for (const width of [1440, 1024, 768, 375]) {
      const colorScheme = width === 375 ? 'dark' : 'light';
      const context = await browser.newContext({ viewport: { width, height: 900 }, colorScheme });
      try {
        await context.addCookies([{ name: 'accessToken', value: owner.token, url: base }]);
        const page = await context.newPage();
        const detail = base + '/dashboard/monitors/' + id;
        await page.goto(detail);
        const section = page.getByRole('region', { name: 'Check History' });
        const visual = section.getByRole(width === 1440 ? 'table' : 'list', { name: 'Monitor check history' });
        await visual.getByText('Scheduled', { exact: true }).first().waitFor();
        await visual.getByText('0 ms', { exact: true }).first().waitFor();
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
        assert.equal(await page.locator('html').getAttribute('data-theme'), colorScheme);
        await section.getByLabel('Target revision').selectOption('all');
        await visual.getByText('Previous target', { exact: true }).first().waitFor();
        await section.getByLabel('Source').selectOption('MANUAL');
        await visual.getByText('Manual', { exact: true }).first().waitFor();
        if (width === 1440) {
          await section.getByLabel('Source').selectOption('');
          await section.getByRole('button', { name: 'Next' }).click();
          await section.getByRole('button', { name: 'Previous' }).click();
          const other = await browser.newContext();
          try {
            await other.addCookies([{ name: 'accessToken', value: foreign.token, url: base }]);
            const page = await other.newPage();
            await page.goto(detail);
            await page.getByRole('button', { name: 'Retry loading monitor' }).waitFor();
            assert.equal(await page.getByRole('region', { name: 'Check History' }).count(), 0);
          } finally { await other.close(); }
        }
        if (width === 375) {
          await section.getByLabel('Target revision').selectOption('current');
          await section.getByText(/No checks match/).waitFor();
          let postCount = 0;
          page.on('request', (entry) => { if (entry.method() === 'POST' && entry.url().endsWith('/checks')) postCount += 1; });
          await page.getByRole('button', { name: 'Check Now' }).click();
          await page.getByRole('heading', { name: 'Manual check result' }).waitFor();
          await visual.getByText('DOWN', { exact: true }).waitFor();
          await visual.getByText('The target returned an unsuccessful HTTP status.').waitFor();
          assert.equal(postCount, 1);
          assert.equal(await section.getByLabel('Source').inputValue(), 'MANUAL');
        }
      } finally { await context.close(); }
    }
    console.log('History browser checks passed at 1440, 1024, 768 and 375 px in light and dark themes.');
  } finally {
    await browser?.close();
    await vite?.close();
    await new Promise((resolve) => server.close(resolve));
  }
}

try {
  const { rows: [identity] } = await db.query(`SELECT current_database() AS name, inet_server_port() AS port,
    (SELECT count(*)::int FROM public.pgmigrations) AS migrations,
    NOT EXISTS (SELECT 1 FROM public.users) AND NOT EXISTS (SELECT 1 FROM public.monitor_checks) AS empty`);
  assert.deepEqual(identity, { name: databaseName, port: Number(target.port), migrations: 10, empty: true });
  env.AUTH_TRUSTED_ORIGINS.push(origin);
  const owner = await account('Owner');
  const foreign = await account('Foreign');
  const id = await monitor(owner, 'Traversal', 2);
  const rival = await monitor(foreign, 'Private');
  await sample(db, id, mockId(5), '1 hour', 2);
  await sample(db, id, mockId(4), '1 hour', 2, 'MANUAL', 'DOWN');
  await sample(db, id, mockId(3), '1 hour 0.000001 seconds', 2, 'SCHEDULED', 'UNKNOWN');
  await sample(db, id, mockId(2), '1 hour 0.000002 seconds', 1, 'MANUAL');
  await sample(db, id, mockId(1), '29 days 23 hours', 2);
  await sample(db, id, mockId(9), '30 days 1 hour', 2);
  await sample(db, id, mockId(10), '-1 hour', 2);
  stage = 'keyset traversal, ownership, filtering and time window';
  const seen = [];
  let cursor;
  do {
    const { body: { data } } = await history(owner, id, { range: '30d', revision: 'all', limit: 2, ...(cursor ? { cursor } : {}) })
      .expect('Cache-Control', 'no-store').expect(200);
    for (const check of data.checks) assert.ok(check.checkedAt >= data.from && check.checkedAt < data.to);
    seen.push(...data.checks.map((check) => check.id));
    cursor = data.pagination.nextCursor;
  } while (cursor && seen.length < 10);
  assert.deepEqual(seen, [5, 4, 3, 2, 1].map(mockId));
  const filtered = await history(owner, id, { range: '7d', source: 'MANUAL', outcome: 'DOWN' }).expect(200);
  assert.deepEqual(filtered.body.data.checks.map((check) => check.id), [mockId(4)]);
  assert.equal(filtered.body.data.checks[0].responseTimeMs, null);
  await history(owner, rival, {}).expect(404);
  await history(foreign, id, {}).expect(404);
  await request(app).get(apiPath(id) + '/checks/' + mockId(5)).set('Cookie', 'accessToken=' + owner.token).expect(404);
  await request(app).get(apiPath(id) + '/checks/' + mockId(4)).set('Cookie', 'accessToken=' + owner.token).expect(200);

  stage = 'concurrent inserts and deletes';
  const first = (await history(owner, id, { limit: 1 }).expect(200)).body.data;
  const writer = await db.connect();
  try {
    await writer.query('BEGIN');
    await sample(writer, id, mockId(6), '2 hours', 2);
    const params = { limit: 10, cursor: first.pagination.nextCursor };
    assert.equal((await history(owner, id, params).expect(200)).body.data.checks.length, 2);
    await writer.query('COMMIT');
    assert.deepEqual((await history(owner, id, params).expect(200)).body.data.checks.map((check) => check.id), [4, 3, 6].map(mockId));
    await writer.query('BEGIN');
    await writer.query('DELETE FROM public.monitors WHERE id = $1', [rival]);
    await history(foreign, rival, {}).expect(200);
    await writer.query('COMMIT');
    await history(foreign, rival, {}).expect(404);
  } finally {
    await writer.query('ROLLBACK');
    writer.release();
  }

  stage = 'target revision and historical attempt';
  await changeTarget(owner, id, 'https://8.8.8.8/b');
  await history(owner, id, { cursor: first.pagination.nextCursor }).expect(409);
  await changeTarget(owner, id, 'https://8.8.8.8/health');
  assert.deepEqual((await history(owner, id, {}).expect(200)).body.data.checks, []);
  const all = await history(owner, id, { revision: 'all' }).expect(200);
  assert.ok(all.body.data.checks.every((check) => check.isHistorical));
  const historical = await request(app).get(apiPath(id) + '/checks/' + mockId(4))
    .set('Cookie', 'accessToken=' + owner.token).expect(200);
  assert.equal(historical.body.data.check.isHistorical, true);

  stage = 'representative query plans and browser seed';
  for (const number of [1, 2, 3]) {
    const large = await monitor(owner, 'Performance ' + number, 2);
    await db.query(`INSERT INTO public.monitor_checks
      (monitor_id, target_revision, source, outcome, status_code, response_time_ms, duration_ms, checked_at)
      SELECT $1, CASE WHEN i <= 7000 THEN 2 ELSE 1 END, 'SCHEDULED', 'UP', 200, 0, 1,
        now() - i * interval '4 minutes' FROM generate_series(1, 10080) i`, [large]);
    if (number === 3) {
      await db.query('ANALYZE public.monitor_checks');
      await plan(owner, large, 'current');
      await plan(owner, large, 'all');
      // Fixture setup positions the boundary at the 6,001st row. The timed query uses keyset pagination.
      const { rows: [boundary] } = await db.query(`SELECT id, target_revision AS "targetRevision",
        to_char(checked_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS "checkedAt"
        FROM public.monitor_checks WHERE monitor_id = $1 ORDER BY checked_at DESC, id DESC OFFSET 6000 LIMIT 1`, [large]);
      await plan(owner, large, 'current', boundary);
      await plan(owner, large, 'all', boundary);
    }
  }
  const browserId = await monitor(owner, 'Browser history', 2);
  await sample(db, browserId, randomUUID(), '1 minute', 1, 'MANUAL', 'UNKNOWN');
  await db.query(`INSERT INTO public.monitor_checks
    (monitor_id, target_revision, source, outcome, status_code, response_time_ms, duration_ms, checked_at)
    SELECT $1, 2, 'SCHEDULED', 'UP', 200, 0, 1, now() - i * interval '1 minute' FROM generate_series(1, 24) i`,
  [browserId]);
  console.log('Live PostgreSQL history traversal, filters, revision, retention, concurrent writes and attempt retrieval passed.');
  if (process.env.WOLFSENSE_BROWSER_MODULE) {
    stage = 'browser history and confirmed manual refresh';
    await verifyBrowser(owner, foreign, browserId);
  }
} catch (error) {
  console.error('History live verification failed at ' + stage + ' (' + (error.code ?? error.name) + ').');
  console.error(error.stack?.match(/monitor-history\.live\.js:\d+:\d+/)?.[0] ?? '');
  process.exitCode = 1;
} finally {
  await closeDatabasePool();
}
