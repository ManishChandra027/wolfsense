// Run with a migrated, empty disposable database and local Chromium tooling.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import process from 'node:process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createServer } from 'vite';
import app from '../../server/src/app.js';
import { env } from '../../server/src/config/env.js';
import { closeDatabasePool, getPool } from '../../server/src/db/index.js';
import { signAccessToken } from '../../server/src/utils/token.js';

const database = new URL(env.DATABASE_URL);
assert.ok(env.NODE_ENV === 'test' && !env.MONITOR_EXECUTION_ENABLED && !env.MONITOR_SCHEDULER_ENABLED &&
  database.hostname === '127.0.0.1' && database.pathname === '/wolfsense_overview_test' &&
  database.port && database.port === process.env.WOLFSENSE_OVERVIEW_TEST_PORT && !database.search && !database.hash,
'Use the explicitly identified disposable overview database.');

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

async function sample(id, age, { revision = 1, outcome = 'UP', latency = 0 } = {}) {
  const unknown = outcome === 'UNKNOWN';
  await db.query(`INSERT INTO public.monitor_checks
    (monitor_id, target_revision, source, outcome, status_code, response_time_ms, duration_ms, failure_code, checked_at)
    VALUES ($1, $2, 'SCHEDULED', $3, $4, $5, 900, $6, now() - $7::interval)`,
  [id, revision, outcome, unknown ? null : 200, unknown ? null : latency, unknown ? 'DNS_UNAVAILABLE' : null, age]);
}

try {
  const { rows: [identity] } = await db.query(`SELECT current_database() AS name, inet_server_port() AS port,
    (SELECT count(*)::int FROM public.pgmigrations) AS migrations,
    NOT EXISTS (SELECT 1 FROM public.users) AND NOT EXISTS (SELECT 1 FROM public.monitor_checks) AS empty`);
  assert.deepEqual(identity, { name: 'wolfsense_overview_test', port: Number(database.port), migrations: 15, empty: true });
  const owner = await account('Overview Owner');
  const other = await account('Empty Owner');
  const checkout = await monitor(owner, 'Checkout API', true, 2);
  const paused = await monitor(owner, 'Archived worker', false, 1);
  await monitor(owner, 'Reports API', true, 1);
  await sample(checkout, '30 minutes', { revision: 2 });
  await sample(checkout, '4 hours', { revision: 2, latency: 0 });
  await sample(checkout, '3 days', { revision: 2, latency: 120 });
  await sample(checkout, '15 days', { revision: 2, latency: 320 });
  await sample(checkout, '1 hour', { revision: 1, latency: 888 });
  await sample(paused, '2 hours', { outcome: 'UNKNOWN' });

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
  const screenshots = process.env.WOLFSENSE_OVERVIEW_SCREENSHOTS;
  if (screenshots) await mkdir(screenshots, { recursive: true });

  for (const width of [1440, 1024, 768, 375]) {
    stage = width + 'px overview';
    const context = await browser.newContext({ viewport: { width, height: 950 }, colorScheme: width === 375 ? 'dark' : 'light' });
    try {
      await context.addCookies([{ name: 'accessToken', value: owner.value, url: origin }]);
      const page = await context.newPage();
      await page.goto(origin + '/dashboard');
      await page.getByRole('link', { name: 'Checkout API' }).waitFor();
      await page.locator('.recharts-line-dot').first().waitFor({ state: 'attached' });
      const latency = page.locator('dl[aria-label="Monitoring summary"] dt').filter({ hasText: 'Average response time' }).locator('..');
      await latency.getByText('0 ms', { exact: true }).waitFor();
      assert.equal(await page.getByText('888 ms', { exact: true }).count(), 0);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      await page.getByRole('button', { name: 'View response time data', exact: true }).focus();
      await page.keyboard.press('Enter');
      await page.getByRole('table', { name: 'Response time buckets in local time' }).getByText('0 ms', { exact: true }).first().waitFor();
      await page.getByRole('button', { name: 'View response time chart', exact: true }).click();
      await page.getByLabel('Time range').selectOption('7d');
      await latency.getByText('40 ms', { exact: true }).waitFor();
      await page.getByLabel('Time range').selectOption('30d');
      await latency.getByText('110 ms', { exact: true }).waitFor();
      await page.getByLabel('Time range').selectOption('24h');
      await latency.getByText('0 ms', { exact: true }).waitFor();
      assert.equal(await page.getByText('UNKNOWN', { exact: true }).count() >= 2, true);
      if (screenshots && (width === 1440 || width === 375)) {
        await page.evaluate(() => scrollTo(0, 0));
        await page.screenshot({ path: join(screenshots, 'overview-' + width + '.png'), fullPage: true });
      }
      if (width === 1440) {
        await page.getByRole('link', { name: 'Checkout API' }).click();
        await page.getByRole('heading', { name: 'Checkout API' }).waitFor();
        await page.goBack();
        await page.getByRole('link', { name: 'Checkout API' }).waitFor();
        await page.route('**/api/v1/monitors/stats?*', (route) => route.abort());
        await page.getByRole('button', { name: 'Refresh' }).click();
        await page.getByRole('button', { name: 'Retry' }).waitFor();
        assert.equal(await page.getByRole('link', { name: 'Checkout API' }).count(), 0);
        await page.unroute('**/api/v1/monitors/stats?*');
        await context.addCookies([{ name: 'accessToken', value: other.value, url: origin }]);
        await page.reload();
        await page.getByText('No monitors yet', { exact: true }).waitFor();
        assert.equal(await page.getByRole('link', { name: 'Checkout API' }).count(), 0);
      }
    } finally { await context.close(); }
  }
  console.log('Overview verified with real Express statistics through Vite at 1440, 1024, 768 and 375 pixels.');
  if (screenshots) console.log('Screenshots: ' + screenshots);
} catch (error) {
  console.error('Overview browser check failed at ' + stage + ' (' + (error.code ?? error.name) + ').');
  console.error(error.stack?.match(/dashboard\.live\.js:\d+:\d+/)?.[0] ?? '');
  process.exitCode = 1;
} finally {
  await browser?.close();
  await vite?.close();
  if (server) await new Promise((resolve) => server.close(resolve));
  await closeDatabasePool();
}
