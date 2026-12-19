// Requires a fresh migrated disposable PostgreSQL database and local Chromium tooling.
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

const dbUrl = new URL(env.DATABASE_URL);
const database = 'wolfsense_ui_test';
assert.ok(env.NODE_ENV === 'test' && !env.MONITOR_EXECUTION_ENABLED && !env.MONITOR_SCHEDULER_ENABLED &&
  dbUrl.hostname === '127.0.0.1' && dbUrl.pathname === '/' + database &&
  dbUrl.port && dbUrl.port === process.env.WOLFSENSE_UI_TEST_PORT && !dbUrl.search && !dbUrl.hash,
'Use a fresh local UI fixture with both execution flags disabled.');

const { chromium } = await import(pathToFileURL(process.env.WOLFSENSE_BROWSER_MODULE).href);
const db = getPool();
const before = process.env.WOLFSENSE_UI_PHASE === 'before';
const phase = before ? 'before' : 'after';
const screenshots = process.env.WOLFSENSE_UI_SCREENSHOTS;
const longName = 'Ingestion-Pipeline-Monitor-With-An-Uninterrupted-Production-Label-For-Wrapping-Checks';
const longTarget = 'https://example.test/' + 'a'.repeat(310);
let api, vite, browser;
let stage = 'identity';

async function open(page, path, heading) {
  await page.goto(path);
  await page.getByRole('heading', { level: 1, name: heading }).waitFor();
}

async function checkWidth(page, label, width) {
  const dimensions = await page.evaluate(() => [document.documentElement.scrollWidth, innerWidth]);
  if (before && dimensions[0] > dimensions[1]) console.log(label + ' at ' + width + 'px overflowed by ' + (dimensions[0] - dimensions[1]) + 'px.');
  if (!before) assert.ok(dimensions[0] <= dimensions[1], label + ' overflows at ' + width + 'px.');
}

async function capture(page, name, width) {
  if (screenshots && [375, 1440].includes(width)) {
    await page.evaluate(() => scrollTo(0, 0));
    await page.screenshot({ path: join(screenshots, phase + '-' + name + '-' + width + '.png'), fullPage: true, animations: 'disabled' });
  }
}

async function assertContrast(page) {
  const contrast = await page.evaluate(() => {
    const style = getComputedStyle(document.documentElement);
    const luminance = (key) => {
      const hex = style.getPropertyValue('--ws-' + key).trim().slice(1);
      const linear = [0, 2, 4].map((offset) => {
        const channel = Number.parseInt(hex.slice(offset, offset + 2), 16) / 255;
        return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2];
    };
    const ratio = (a, b) => (Math.max(luminance(a), luminance(b)) + 0.05) / (Math.min(luminance(a), luminance(b)) + 0.05);
    return {
      text: Math.min(...[
        ['foreground', 'background'], ['secondary-foreground', 'surface'], ['primary', 'surface'],
        ['primary', 'background'], ['primary-foreground', 'primary'], ['success-foreground', 'success-surface'],
        ['warning-foreground', 'warning-surface'], ['error-foreground', 'error-surface'],
      ].map(([a, b]) => ratio(a, b))),
      boundary: Math.min(ratio('control-border', 'surface'), ratio('focus', 'surface')),
    };
  });
  assert.ok(contrast.text >= 4.5 && contrast.boundary >= 3, JSON.stringify(contrast));
  return [contrast.text.toFixed(2), contrast.boundary.toFixed(2)];
}

async function assertOverviewInteractions(page, width) {
  const summary = page.locator('dl[aria-label="Monitoring summary"]');
  assert.equal(await summary.evaluate((element) => getComputedStyle(element).gridTemplateColumns.split(' ').length),
    width < 360 ? 1 : width >= 1280 ? 4 : 2);
  const overview = page.getByRole('region', { name: 'Monitor overview' });
  await overview.getByRole('heading', { level: 3 }).first().waitFor();
  assert.equal(await overview.getByRole('table').count(), 0);
  if (![375, 1440].includes(width)) return;
  const openMonitors = await page.getByRole('link', { name: 'Open Monitors' }).boundingBox();
  assert.ok(openMonitors.width >= 44 && openMonitors.height >= 44);
  const disclosure = page.getByText('View response time data', { exact: true });
  await disclosure.focus();
  assert.equal(await disclosure.evaluate((element) => getComputedStyle(element).outlineStyle), 'solid');
  await page.keyboard.press('Enter');
  await page.getByRole('table', { name: 'Response time buckets in local time' }).getByText('0 ms', { exact: true }).waitFor();
  await page.keyboard.press('Enter');

  const request = '**/api/v1/monitors/stats?*';
  const release = Promise.withResolvers();
  let continuation;
  await page.route(request, (route) => {
    continuation = release.promise.then(() => route.continue());
    return continuation;
  });
  try {
    await page.getByRole('button', { name: 'Refresh', exact: true }).click();
    const loader = page.getByRole('status').filter({ hasText: 'Loading monitoring statistics' });
    await loader.waitFor();
    assert.equal(await loader.locator('svg').evaluate((element) => getComputedStyle(element).animationName), 'none');
  } finally {
    release.resolve();
    await continuation;
    await page.unroute(request);
  }
  await overview.waitFor();
}

try {
  const { rows: [identity] } = await db.query(`SELECT current_database() AS database, inet_server_port() AS port,
    (SELECT count(*)::int FROM public.pgmigrations) AS migrations,
    NOT EXISTS (SELECT 1 FROM public.users) AND NOT EXISTS (SELECT 1 FROM public.monitor_checks) AS empty`);
  assert.deepEqual(identity, { database, port: Number(dbUrl.port), migrations: 11, empty: true });
  const { rows: [{ id: userId }] } = await db.query(`INSERT INTO public.users (email, full_name, password_hash, email_verified_at)
    VALUES ('ui-fixture@example.test', 'Jordan Rivera', 'fixture-hash', now()) RETURNING id`);
  const { rows: [{ id: sessionId }] } = await db.query(`INSERT INTO public.auth_sessions (user_id, refresh_token_hash, expires_at)
    VALUES ($1, $2, now() + interval '1 day') RETURNING id`, [userId, randomUUID().replaceAll('-', '').repeat(2)]);
  const { rows: [{ id: unverifiedId }] } = await db.query(`INSERT INTO public.users (email, full_name, password_hash)
    VALUES ('ui-unverified@example.test', 'Pending User', 'fixture-hash') RETURNING id`);
  const { rows: [{ id: unverifiedSessionId }] } = await db.query(`INSERT INTO public.auth_sessions (user_id, refresh_token_hash, expires_at)
    VALUES ($1, $2, now() + interval '1 day') RETURNING id`, [unverifiedId, randomUUID().replaceAll('-', '').repeat(2)]);
  const { rows: [{ id: monitorId }] } = await db.query(`INSERT INTO public.monitors
    (user_id, name, target_url, target_revision) VALUES ($1, $2, $3, 2) RETURNING id`, [userId, longName, longTarget]);
  await db.query(`INSERT INTO public.monitors (user_id, name, target_url, is_active, next_check_at)
    VALUES ($1, 'Billing gateway', 'https://example.test/billing', false, NULL),
           ($1, 'Public documentation', 'https://example.test/docs', false, NULL)`, [userId]);
  await db.query(`INSERT INTO public.monitor_checks
    (monitor_id, target_revision, source, outcome, status_code, response_time_ms, duration_ms, checked_at, failure_code)
    VALUES
      ($1, 2, 'SCHEDULED', 'UP', 200, 0, 1, date_trunc('hour', now()) - interval '1 hour' + interval '10 minutes', NULL),
      ($1, 2, 'MANUAL', 'DOWN', 503, 280, 300, date_trunc('hour', now()) - interval '2 hours', 'HTTP_STATUS_ERROR'),
      ($1, 2, 'SCHEDULED', 'UP', 200, 112, 120, date_trunc('hour', now()) - interval '4 hours', NULL),
      ($1, 2, 'SCHEDULED', 'UP', 200, 151, 160, date_trunc('hour', now()) - interval '5 hours', NULL),
      ($1, 1, 'SCHEDULED', 'UNKNOWN', NULL, NULL, 50, date_trunc('hour', now()) - interval '3 hours', 'DNS_UNAVAILABLE')`, [monitorId]);

  api = app.listen(0, '127.0.0.1');
  await once(api, 'listening');
  vite = await createServer({
    root: fileURLToPath(new URL('../', import.meta.url)), logLevel: 'error',
    server: { host: '127.0.0.1', port: 0, strictPort: true,
      proxy: { '^/api(?:/|\\?|$)': { target: 'http://127.0.0.1:' + api.address().port } } },
  });
  await vite.listen();
  const base = 'http://127.0.0.1:' + vite.httpServer.address().port;
  env.AUTH_TRUSTED_ORIGINS.push(base);
  browser = await chromium.launch({ executablePath: process.env.WOLFSENSE_BROWSER_EXECUTABLE });
  if (screenshots) await mkdir(screenshots, { recursive: true });
  const widths = before ? [320, 375, 1440] : [320, 375, 390, 768, 1024, 1440, 1920];

  for (const width of widths) {
    const colorScheme = width < 640 ? 'dark' : 'light';
    const context = await browser.newContext({ viewport: { width, height: 930 }, colorScheme, reducedMotion: 'reduce' });
    try {
      const page = await context.newPage();
      stage = width + ' public';
      await open(page, base, before ? 'WolfSense' : /Monitor the endpoints/);
      await page.getByRole('link', { name: 'Create account' }).waitFor();
      assert.equal(await page.locator('html').getAttribute('data-theme'), colorScheme);
      if (!before && [375, 1440].includes(width)) {
        console.log(colorScheme + ' minimum sampled text/control contrast ' + (await assertContrast(page)).join('/'));
      }
      await checkWidth(page, 'Landing', width);
      await capture(page, 'landing', width);
      for (const [route, heading] of [['/login', 'Sign in'], ['/signup', 'Create an account'],
        ['/forgot-password', 'Forgot password?'], ['/verify-reset-otp', 'Verify reset code'], ['/reset-password', 'Set a new password']]) {
        if (before && route !== '/login') continue;
        stage = width + ' ' + route;
        await open(page, base + route, heading);
        await checkWidth(page, heading, width);
        if (route === '/login') await capture(page, 'sign-in', width);
      }

      await context.addCookies([{ name: 'accessToken', value: signAccessToken(userId, sessionId), url: base }]);
      stage = width + ' overview';
      await open(page, base + '/dashboard', 'Overview');
      await page.getByRole('link', { name: longName }).waitFor();
      await page.locator('.recharts-line-dot').first().waitFor({ state: 'attached' });
      await checkWidth(page, 'Overview', width);
      await capture(page, 'overview', width);
      if (!before) {
        stage = width + ' overview interactions';
        await assertOverviewInteractions(page, width);
      }
      stage = width + ' monitors';
      await open(page, base + '/dashboard/monitors', 'Monitors');
      await page.getByRole('link', { name: longName }).waitFor();
      await checkWidth(page, 'Monitors', width);
      if (!before && [375, 1440].includes(width)) {
        const opener = page.getByRole('button', { name: 'Add monitor' });
        await opener.click();
        const dialog = page.getByRole('dialog', { name: 'Add monitor' });
        await dialog.getByLabel(/^Monitor name/).waitFor();
        assert.ok(await dialog.getByLabel(/^Monitor name/).evaluate((element) => document.activeElement === element));
        await page.keyboard.press('Escape');
        await dialog.waitFor({ state: 'hidden' });
        assert.ok(await opener.evaluate((element) => document.activeElement === element));
      }
      stage = width + ' details';
      await page.getByRole('link', { name: longName }).click();
      await page.getByRole('heading', { level: 1, name: longName }).waitFor();
      const history = page.getByRole('region', { name: 'Check History' });
      await history.getByLabel('Target revision').selectOption('all');
      await history.getByText('Previous target', { exact: true }).filter({ visible: true }).first().waitFor();
      await page.locator('.recharts-line-dot').first().waitFor({ state: 'attached' });
      await checkWidth(page, 'Details', width);
      await capture(page, 'details', width);
      if (!before && width === 390) {
        await page.getByRole('button', { name: 'Check Now' }).click();
        await page.getByRole('alert').getByText('Manual monitor checks are unavailable.').waitFor();
      }
      stage = width + ' settings';
      await open(page, base + '/dashboard/settings', 'Settings');
      await checkWidth(page, 'Settings', width);
      if (!before && [375, 1440].includes(width)) {
        const opposite = colorScheme === 'dark' ? 'Light' : 'Dark';
        const theme = page.getByRole('region', { name: 'Appearance' });
        await theme.getByText(opposite, { exact: true }).click();
        assert.equal(await page.locator('html').getAttribute('data-theme'), opposite.toLowerCase());
        assert.ok(await page.getByRole('banner').getByRole('radio', { name: opposite }).isChecked());
        await theme.getByText('System', { exact: true }).click();
        assert.equal(await page.locator('html').getAttribute('data-theme'), colorScheme);
        if (width === 375) {
          const opener = page.getByRole('button', { name: 'Open navigation' });
          const target = await opener.boundingBox();
          assert.ok(target.width >= 44 && target.height >= 44);
          await opener.click();
          const drawer = page.getByRole('dialog', { name: 'Dashboard navigation' });
          const close = drawer.getByRole('button', { name: 'Close navigation' });
          assert.ok(await close.evaluate((element) => document.activeElement === element));
          const planned = drawer.getByLabel('Planned modules');
          assert.ok(await drawer.getByRole('link', { name: 'Incidents' }).isVisible());
          assert.ok(await drawer.getByRole('link', { name: 'Alerts' }).isVisible());
          const statusPages = drawer.getByRole('link', { name: 'Status Pages, planned' });
          assert.equal(await statusPages.isVisible(), false);
          await planned.focus();
          await page.keyboard.press('Enter');
          await statusPages.waitFor();
          await page.keyboard.press('Escape');
          await drawer.waitFor({ state: 'hidden' });
          assert.ok(await opener.evaluate((element) => document.activeElement === element));
        } else {
          // A 720px CSS viewport gives the reflow width of a 1440px canvas at 200%.
          await page.setViewportSize({ width: 720, height: 930 });
          await checkWidth(page, 'Settings at 200% reflow width', 720);
        }
        await open(page, base + '/dashboard/analytics', 'Overview');
        assert.equal(new URL(page.url()).pathname, '/dashboard');
        await context.addCookies([{ name: 'accessToken', value: signAccessToken(unverifiedId, unverifiedSessionId), url: base }]);
        await open(page, base + '/verify-email', 'Verify your email');
        await checkWidth(page, 'Verify email', width);
      }
    } finally {
      await context.close();
    }
  }
  console.log(phase + ' UI inspected at ' + widths.join(', ') + ' px with a disposable fixture.');
} catch (error) {
  console.error('UI fixture failed at ' + stage + ' (' + (error.code ?? error.name) + ').');
  console.error(error.message.split('\n').slice(0, 3).join('\n'));
  console.error(error.stack?.match(/ui-refinement\.live\.js:\d+:\d+/)?.[0] ?? '');
  process.exitCode = 1;
} finally {
  await browser?.close();
  await vite?.close();
  if (api) await new Promise((resolve) => api.close(resolve));
  await closeDatabasePool();
}
