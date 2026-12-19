// Run only against an empty disposable database with all migrations applied.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdir } from 'node:fs/promises';
import { registerHooks } from 'node:module';
import { join } from 'node:path';
import process from 'node:process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createServer } from 'vite';
import { env } from '../../server/src/config/env.js';
import { closeDatabasePool, getPool } from '../../server/src/db/index.js';
import { signAccessToken } from '../../server/src/utils/token.js';

const database = new URL(env.DATABASE_URL);
const databaseName = 'wolfsense_details_test';
assert.ok(env.NODE_ENV === 'test' && env.MONITOR_EXECUTION_ENABLED && !env.MONITOR_SCHEDULER_ENABLED &&
  database.hostname === '127.0.0.1' && database.pathname === '/' + databaseName &&
  database.port && database.port === process.env.WOLFSENSE_DETAILS_TEST_PORT && !database.search && !database.hash,
'Use the explicitly identified disposable details database.');

const engine = 'data:text/javascript,' + encodeURIComponent(`
  export async function checkMonitorTarget() {
    return { outcome: 'DOWN', statusCode: 503, responseTimeMs: 60, durationMs: 61,
      failureCode: 'HTTP_STATUS_ERROR', checkedAt: new Date().toISOString() };
  }
`);
const hooks = registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === './health-check.service.js' && context.parentURL?.endsWith('/services/manual-check.service.js')) {
      return { url: engine, shortCircuit: true };
    }
    return nextResolve(specifier, context);
  },
});
const { default: app } = await import('../../server/src/app.js');
hooks.deregister();

const { chromium } = await import(pathToFileURL(process.env.WOLFSENSE_BROWSER_MODULE).href);
const db = getPool();
let server, vite, browser;
let stage = 'database identity';

async function account(label) {
  const { rows: [{ id }] } = await db.query(`INSERT INTO public.users (email, full_name, password_hash, email_verified_at)
    VALUES ($1, $2, 'fixture-hash', now()) RETURNING id`, [label.toLowerCase().replaceAll(' ', '-') + '@example.test', label]);
  const { rows: [{ id: session }] } = await db.query(`INSERT INTO public.auth_sessions (user_id, refresh_token_hash, expires_at)
    VALUES ($1, $2, now() + interval '1 day') RETURNING id`, [id, randomUUID().replaceAll('-', '').repeat(2)]);
  return { id, value: signAccessToken(id, session) };
}

async function monitor(owner, name, active, revision) {
  const { rows: [{ id }] } = await db.query(`INSERT INTO public.monitors
    (user_id, name, target_url, is_active, next_check_at, target_revision)
    VALUES ($1, $2, 'https://8.8.8.8/health', $3, CASE WHEN $3 THEN now() END, $4) RETURNING id`,
  [owner.id, name, active, revision]);
  return id;
}

async function sample(id, age, revision, latency) {
  await db.query(`INSERT INTO public.monitor_checks
    (monitor_id, target_revision, source, outcome, status_code, response_time_ms, duration_ms, checked_at)
    VALUES ($1, $2, 'SCHEDULED', 'UP', 200, $3, 999, now() - $4::interval)`, [id, revision, latency, age]);
}

try {
  const { rows: [identity] } = await db.query(`SELECT current_database() AS name, inet_server_port() AS port,
    (SELECT count(*)::int FROM public.pgmigrations) AS migrations,
    NOT EXISTS (SELECT 1 FROM public.users) AND NOT EXISTS (SELECT 1 FROM public.monitor_checks) AS empty`);
  assert.deepEqual(identity, { name: databaseName, port: Number(database.port), migrations: 11, empty: true });
  const owner = await account('Details Owner');
  const other = await account('Other Owner');
  const checkout = await monitor(owner, 'Checkout API', true, 2);
  const archived = await monitor(owner, 'Archived worker', false, 1);
  await sample(checkout, '30 minutes', 2, 0);
  await sample(checkout, '4 hours', 2, 0);
  await sample(checkout, '3 days', 2, 120);
  await sample(checkout, '15 days', 2, 320);
  await sample(checkout, '1 minute', 1, 888);
  await sample(archived, '3 days', 1, 75);

  stage = 'Vite proxy and Chromium';
  server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  vite = await createServer({
    root: fileURLToPath(new URL('../', import.meta.url)), logLevel: 'error',
    server: { host: '127.0.0.1', port: 0, strictPort: true,
      proxy: { '^/api(?:/|\\?|$)': { target: 'http://127.0.0.1:' + server.address().port } } },
  });
  await vite.listen();
  const origin = 'http://127.0.0.1:' + vite.httpServer.address().port;
  env.AUTH_TRUSTED_ORIGINS.push(origin);
  browser = await chromium.launch({ executablePath: process.env.WOLFSENSE_BROWSER_EXECUTABLE, headless: true });
  const screenshots = process.env.WOLFSENSE_DETAILS_SCREENSHOTS;
  if (screenshots) await mkdir(screenshots, { recursive: true });
  const details = origin + '/dashboard/monitors/';
  const statsRoute = '**/api/v1/monitors/' + checkout + '/stats?*';
  const metric = (page, name) => page.getByRole('term').filter({ hasText: new RegExp('^' + name + '$') }).locator('..');

  for (const width of [1440, 1024, 768, 375]) {
    stage = width + 'px layout, themes, data and local ranges';
    const context = await browser.newContext({ viewport: { width, height: 950 }, colorScheme: width === 375 ? 'dark' : 'light' });
    try {
      await context.addCookies([{ name: 'accessToken', value: owner.value, url: origin }]);
      const page = await context.newPage();
      await page.goto(details + checkout);
      await page.getByRole('heading', { name: 'Checkout API' }).waitFor();
      await page.locator('.recharts-line-dot').first().waitFor({ state: 'attached' });
      await metric(page, 'Average response time').getByText('0 ms', { exact: true }).waitFor();
      await page.getByRole('region', { name: 'Latest observed availability' }).getByText('UP', { exact: true }).waitFor();
      assert.equal(await page.getByText('888 ms', { exact: true }).count(), 0);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      assert.equal(await page.locator('html').getAttribute('data-theme'), width === 375 ? 'dark' : 'light');
      const disclosure = page.getByRole('button', { name: 'View response time data', exact: true });
      await disclosure.focus();
      await page.keyboard.press('Enter');
      const table = page.getByRole('table', { name: 'Response time buckets in local time' });
      await table.getByText('0 ms', { exact: true }).first().waitFor();
      assert.equal(await table.getByText('—', { exact: true }).count(), 0);
      await page.getByRole('button', { name: 'View response time chart', exact: true }).click();
      await page.getByLabel('Time range').selectOption('7d');
      await metric(page, 'Average response time').getByText('40 ms', { exact: true }).waitFor();
      await page.getByLabel('Time range').selectOption('30d');
      await metric(page, 'Average response time').getByText('110 ms', { exact: true }).waitFor();
      await page.getByLabel('Time range').selectOption('24h');
      await metric(page, 'Average response time').getByText('0 ms', { exact: true }).waitFor();
      if (screenshots && (width === 1440 || width === 375)) {
        await page.evaluate(() => scrollTo(0, 0));
        await page.screenshot({ path: join(screenshots, 'monitor-details-' + width + '.png'), fullPage: true });
      }
      if (width === 1440) {
        stage = 'older observation and paused monitor';
        await page.getByRole('link', { name: 'Back to Monitors' }).click();
        await page.getByRole('link', { name: 'Archived worker' }).click();
        await page.getByText('No checks were recorded in this range.').waitFor();
        await page.getByText('Paused', { exact: true }).waitFor();
        await page.getByRole('region', { name: 'Latest observed availability' }).getByText('UP', { exact: true }).waitFor();
        await page.getByText('75 ms', { exact: true }).waitFor();
        assert.equal(await page.getByRole('button', { name: 'Check Now' }).count(), 0);

        stage = 'monitor navigation, statistics failure and account ownership';
        await page.goBack();
        await page.getByRole('link', { name: 'Checkout API' }).click();
        await page.getByRole('region', { name: 'Latest observed availability' }).getByText('UP', { exact: true }).waitFor();
        await page.route(statsRoute, (route) => route.abort());
        await page.getByRole('button', { name: 'Refresh statistics' }).click();
        await page.getByRole('button', { name: 'Retry statistics' }).waitFor();
        assert.ok(await page.getByRole('button', { name: 'Edit' }).isEnabled());
        assert.equal(await page.getByText('75 ms', { exact: true }).count(), 0);
        await page.unroute(statsRoute);

        const otherContext = await browser.newContext();
        try {
          await otherContext.addCookies([{ name: 'accessToken', value: other.value, url: origin }]);
          const foreign = await otherContext.newPage();
          await foreign.goto(details + checkout);
          await foreign.getByRole('button', { name: 'Retry loading monitor' }).waitFor();
          assert.equal(await foreign.getByRole('heading', { name: 'Checkout API' }).count(), 0);
          assert.equal(await foreign.getByRole('button', { name: 'Edit' }).count(), 0);
        } finally { await otherContext.close(); }
      }
      if (width === 375) {
        stage = 'persisted manual check and target revision';
        let attempts = 0;
        page.on('request', (request) => {
          if (request.method() === 'POST' && request.url().endsWith('/' + checkout + '/checks')) attempts += 1;
        });
        await page.getByRole('button', { name: 'Check Now' }).click();
        await page.getByRole('heading', { name: 'Manual check result' }).waitFor();
        await metric(page, 'Average response time').getByText('20 ms', { exact: true }).waitFor();
        await metric(page, 'Observed uptime').getByText('66.67%', { exact: true }).waitFor();
        assert.equal(attempts, 1);
        const { rows: [persisted] } = await db.query(`SELECT count(*)::int AS count FROM public.monitor_checks
          WHERE monitor_id = $1 AND source = 'MANUAL' AND outcome = 'DOWN'`, [checkout]);
        assert.equal(persisted.count, 1);
        await page.getByRole('button', { name: 'Edit' }).click();
        const dialog = page.getByRole('dialog');
        await dialog.getByLabel('Target URL').fill('https://8.8.8.8/new-target');
        await dialog.getByRole('button', { name: /Save/ }).click();
        await page.getByText('https://8.8.8.8/new-target', { exact: true }).waitFor();
        await page.getByText('Pending', { exact: true }).waitFor();
        await page.getByText('No checks were recorded in this range.').waitFor();
        assert.equal(await page.getByRole('heading', { name: 'Manual check result' }).count(), 0);
        assert.equal(await page.getByText('20 ms', { exact: true }).count(), 0);
        assert.equal(attempts, 1);
      }
    } finally { await context.close(); }
  }
  console.log('Monitor details verified through Express and Vite at 1440, 1024, 768 and 375 pixels.');
  if (screenshots) console.log('Screenshots: ' + screenshots);
} catch (error) {
  console.error('Monitor details browser check failed at ' + stage + ' (' + (error.code ?? error.name) + ').');
  console.error(error.stack?.match(/monitor-details\.live\.js:\d+:\d+/)?.[0] ?? '');
  process.exitCode = 1;
} finally {
  await browser?.close();
  await vite?.close();
  if (server) await new Promise((resolve) => server.close(resolve));
  await closeDatabasePool();
}
