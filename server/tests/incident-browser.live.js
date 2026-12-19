// Use an empty migrated database, local Chromium and the optional Playwright module.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createServer } from '../../client/node_modules/vite/dist/node/index.js';
import { startMonitorLive, stopMonitorLive } from '../src/services/monitor-live.service.js';
import { recordMonitorCheck } from '../src/services/monitor-check.service.js';
import { findOwnerMonitorCheckSnapshot } from '../src/repositories/monitor.repository.js';
import app from '../src/app.js';
import { env } from '../src/config/env.js';
import { closeDatabasePool, getPool } from '../src/db/index.js';
import { signAccessToken } from '../src/utils/token.js';

const url = new URL(env.DATABASE_URL);
const name = 'wolfsense_incident_browser_test';
assert.ok(env.NODE_ENV === 'test' && !env.MONITOR_EXECUTION_ENABLED && !env.MONITOR_SCHEDULER_ENABLED &&
  url.hostname === '127.0.0.1' && url.pathname === '/' + name && !url.search && !url.hash &&
  url.port && url.port === process.env.WOLFSENSE_INCIDENT_BROWSER_TEST_PORT);
const { chromium } = await import(pathToFileURL(process.env.WOLFSENSE_BROWSER_MODULE).href);
const db = getPool();
const rows = async (sql, params) => (await db.query(sql, params)).rows;
let api, vite, browser;
try {
  assert.deepEqual(await rows(`SELECT current_database() AS name, inet_server_port() AS port,
    NOT EXISTS (SELECT 1 FROM users) AS empty`), [{ name, port: Number(url.port), empty: true }]);
  const [{ id }] = await rows(`INSERT INTO users (email, full_name, password_hash, email_verified_at)
    VALUES ('viewer@example.test', 'Demo Viewer', 'fixture', now()) RETURNING id`);
  const [{ id: sid }] = await rows(`INSERT INTO auth_sessions (user_id, refresh_token_hash, expires_at)
    VALUES ($1, $2, now() + interval '1 hour') RETURNING id`, [id, randomUUID().replaceAll('-', '').repeat(2)]);
  const [{ id: monitorId }] = await rows(`INSERT INTO monitors (user_id, name, target_url, target_revision)
    VALUES ($1, 'Storefront API', 'https://example.test/', 2) RETURNING id`, [id]);
  await db.query(`INSERT INTO incidents (monitor_id, target_revision, status, started_at, ended_at, end_reason)
    SELECT $1, CASE WHEN n = 2 THEN 1 ELSE 2 END,
      CASE n WHEN 0 THEN 'OPEN' WHEN 2 THEN 'CANCELLED' ELSE 'RESOLVED' END,
      now() - n * interval '1 day' - interval '12 minutes',
      CASE WHEN n > 0 THEN now() - n * interval '1 day' END,
      CASE WHEN n = 2 THEN 'TARGET_CHANGED' WHEN n > 0 THEN 'RECOVERED' END
    FROM generate_series(0, 10) n`, [monitorId]);
  api = app.listen(0, '127.0.0.1');
  startMonitorLive(api);
  let transport;
  api.on('upgrade', (request, socket) => {
    if (request.url.startsWith('/api/v1/live/')) transport = socket;
  });
  await once(api, 'listening');
  vite = await createServer({
    root: fileURLToPath(new URL('../../client/', import.meta.url)), logLevel: 'error',
    server: { host: '127.0.0.1', port: 0, strictPort: true,
      proxy: { '^/api(?:/|\\?|$)': { ws: true, target: 'http://127.0.0.1:' + api.address().port } } },
  });
  await vite.listen();
  const origin = 'http://127.0.0.1:' + vite.httpServer.address().port;
  env.AUTH_TRUSTED_ORIGINS.push(origin);
  browser = await chromium.launch({ executablePath: process.env.WOLFSENSE_BROWSER_EXECUTABLE });
  const context = await browser.newContext();
  await context.addCookies([{ name: 'accessToken', value: signAccessToken(id, sid), url: origin, httpOnly: true }]);
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.name));
  page.setDefaultTimeout(15000);
  await page.goto(origin + '/dashboard/alerts');
  await page.getByText('Live', { exact: true }).waitFor();
  const toggle = page.getByRole('switch', { name: 'Email alerts' });
  await toggle.waitFor();
  assert.equal(await toggle.isChecked(), false);
  await page.getByText('Email alerts', { exact: true }).click();
  await page.getByRole('button', { name: 'Save changes' }).click();
  await page.getByText('Preference saved.').waitFor();
  await page.reload();
  await toggle.waitFor();
  assert.equal(await toggle.isChecked(), true);
  await page.getByText('Email alerts', { exact: true }).click();
  await page.getByRole('button', { name: 'Save changes' }).click();
  await page.getByText('Preference saved.').waitFor();
  assert.equal(await toggle.isChecked(), false);
  for (const width of [1440, 375]) {
    await page.setViewportSize({ width, height: 900 });
    for (const colorScheme of ['light', 'dark']) {
      await page.emulateMedia({ colorScheme });
      await page.locator('html[data-theme="' + colorScheme + '"]').waitFor();
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      if (process.env.WOLFSENSE_SCREENSHOTS) {
        await page.screenshot({ path: process.env.WOLFSENSE_SCREENSHOTS + '/alerts-' + width + '-' + colorScheme + '.png' });
      }
    }
  }
  console.log('Alerts save, reload and responsive themes passed.');
  await page.goto(origin + '/dashboard/incidents');
  const button = (name) => page.getByRole('button', { name, exact: true });
  const history = page.getByRole('list', { name: 'Incident history' });
  await history.getByText('Previous target').waitFor();
  for (const width of [1440, 375]) {
    await page.setViewportSize({ width, height: 900 });
    for (const colorScheme of ['light', 'dark']) {
      await page.emulateMedia({ colorScheme });
      await page.locator('html[data-theme="' + colorScheme + '"]').waitFor();
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      for (const label of ['Ongoing', 'Recovered', 'Target changed']) assert.ok(await history.getByText(label).first().isVisible());
      if (process.env.WOLFSENSE_SCREENSHOTS) {
        await page.screenshot({ path: process.env.WOLFSENSE_SCREENSHOTS + '/incidents-' + width + '-' + colorScheme + '.png' });
      }
      console.log('Incident layout passed', width, colorScheme);
    }
    if (width < 1024) await button('Open navigation').click();
    const nav = page.getByRole(width < 1024 ? 'dialog' : 'complementary');
    await nav.getByRole('link', { name: 'Incidents', exact: true }).click();
    await history.getByText('Ongoing').waitFor();
  }
  await button('Next').click();
  await page.getByText('Page 2').waitFor();
  await button('Previous').click();
  await history.getByText('Ongoing').waitFor();
  await button('Cancelled').click();
  await history.getByText('Target changed').waitFor();
  await history.getByRole('link', { name: 'Storefront API' }).click();
  await page.getByRole('link', { name: 'View Incidents' }).click();
  await page.waitForURL(origin + '/dashboard/incidents?monitorId=' + monitorId);
  await history.getByText('Ongoing').waitFor();
  await page.getByRole('link', { name: 'All incidents' }).click();
  await page.waitForURL(origin + '/dashboard/incidents');
  await page.goto(origin + '/dashboard/monitors/' + monitorId);
  await page.getByText('Live', { exact: true }).waitFor();
  await page.getByRole('heading', { name: 'Storefront API' }).waitFor();
  await page.getByText('No checks match these filters on this page.').waitFor();
  const snapshot = await findOwnerMonitorCheckSnapshot(id, monitorId);
  const refresh = page.waitForResponse((res) => res.url().includes('/' + monitorId + '/stats?') && res.ok());
  const stored = await recordMonitorCheck(snapshot, {
    outcome: 'UP', durationMs: 80, responseTimeMs: 77, statusCode: 200,
    failureCode: null, checkedAt: new Date().toISOString(),
  }, 'SCHEDULED', randomUUID());
  assert.equal(stored.status, 'stored');
  await refresh;
  await page.getByText(/77\s*ms/).first().waitFor();
  console.log('WebSocket upgrade and committed check refresh passed.');
  await page.goto(origin + '/dashboard');
  await page.getByText('Live', { exact: true }).waitFor();
  await page.getByRole('link', { name: 'Storefront API' }).waitFor();
  const previous = transport;
  const sync = page.waitForResponse((res) => res.url().includes('/monitors/stats?') && res.ok());
  previous.destroy();
  await page.getByText('Reconnecting', { exact: true }).waitFor();
  await page.getByText('Live', { exact: true }).waitFor();
  await sync;
  assert.notEqual(transport, previous);
  const closed = once(transport, 'close');
  await page.getByLabel('Account menu').click();
  await button('Sign out').click();
  await page.waitForURL('**/login');
  await closed;
  assert.equal((await rows('SELECT revoked_at IS NOT NULL AS revoked FROM auth_sessions WHERE id = $1', [sid]))[0].revoked, true);
  console.log('Overview reconnected, synchronized and closed its socket on logout.');
  assert.deepEqual(errors, []);
  console.log('Incident navigation, pagination, filtering and details round trip passed.');
} finally {
  await browser?.close();
  await vite?.close();
  await stopMonitorLive();
  await closeDatabasePool();
}
