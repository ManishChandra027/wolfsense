// Run with the explicitly identified disposable PostgreSQL database and fake mail/health checks.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { registerHooks } from 'node:module';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import nodemailer from 'nodemailer';
import { startMonitorLive, stopMonitorLive } from '../src/services/monitor-live.service.js';
import { env } from '../src/config/env.js';
import { closeDatabasePool, getPool } from '../src/db/index.js';

const url = new URL(env.DATABASE_URL);
assert.ok(env.NODE_ENV === 'test' && url.hostname === '127.0.0.1' &&
  url.pathname === '/wolfsense_integrated_test' && url.port === process.env.WOLFSENSE_INTEGRATED_TEST_PORT &&
  url.port && !url.search && !url.hash && env.SMTP_HOST === 'smtp.example.test' &&
  env.MONITOR_EXECUTION_ENABLED && env.MONITOR_SCHEDULER_ENABLED, 'Use the isolated integrated fixture.');

const delivered = new Map();
const originalMail = nodemailer.createTransport;
nodemailer.createTransport = () => ({
  async sendMail(message) {
    const code = /\b[0-9]{6}\b/.exec(message.text)?.[0];
    if (code) delivered.set(message.to.address, code);
    return { accepted: [message.to.address] };
  },
});
const fixture = 'data:text/javascript,' + encodeURIComponent(`
  export async function checkMonitorTarget() {
    return { outcome: 'UP', statusCode: 200, responseTimeMs: 0, durationMs: 1,
      failureCode: null, checkedAt: new Date().toISOString() };
  }
`);
const hooks = registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === './health-check.service.js' &&
      /\/(manual-check|monitor-scheduler)\.service\.js$/.test(context.parentURL ?? '')) {
      return { url: fixture, shortCircuit: true };
    }
    return nextResolve(specifier, context);
  },
});
const { default: app } = await import('../src/app.js');
const { startMonitorScheduler, stopMonitorScheduler } = await import('../src/services/monitor-scheduler.service.js');
hooks.deregister();
const { chromium } = await import(pathToFileURL(process.env.WOLFSENSE_BROWSER_MODULE).href);
const { createServer } = await import('../../client/node_modules/vite/dist/node/index.js');
const db = getPool();
let stage = 'database identity';
let api, vite, browser;
const oldPassword = 'a disposable browser password';
const newPassword = 'a different disposable password';

async function registerAndVerify(page, origin, email, name) {
  await page.goto(origin + '/signup');
  await page.getByLabel(/^Full name/).fill(name);
  await page.getByLabel(/^Email address/).fill(email);
  await page.getByLabel(/^Password/).fill(oldPassword);
  await page.getByLabel(/^Confirm password/).fill(oldPassword);
  await page.getByRole('button', { name: 'Create account' }).click();
  await page.waitForURL('**/verify-email');
  await page.getByRole('button', { name: 'Send verification code' }).click();
  await page.getByText(/Code expires in/).waitFor();
  assert.ok(delivered.has(email));
  await page.getByLabel(/^Verification code/).fill(delivered.get(email));
  await page.getByRole('button', { name: 'Verify email' }).click();
  await page.getByRole('heading', { name: 'Overview' }).waitFor();
}

async function login(page, email, password) {
  await page.getByRole('heading', { name: 'Sign in' }).waitFor();
  await page.getByLabel(/^Email address/).fill(email);
  await page.getByLabel(/^Password/).fill(password);
  await page.getByRole('button', { name: 'Sign in' }).click();
}

try {
  const { rows: [identity] } = await db.query(`SELECT current_database() AS name, inet_server_port() AS port,
    (SELECT count(*)::int FROM public.pgmigrations) AS migrations, NOT EXISTS (SELECT 1 FROM public.users) AS empty`);
  assert.deepEqual(identity, { name: 'wolfsense_integrated_test', port: Number(url.port), migrations: 15, empty: true });
  api = app.listen(0, '127.0.0.1');
  startMonitorLive(api);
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
  const desktop = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: 'light' });
  const mobile = await browser.newContext({ viewport: { width: 375, height: 820 }, colorScheme: 'dark' });
  const owner = await desktop.newPage();
  const other = await mobile.newPage();
  const email = 'integrated-owner@example.test';
  stage = 'register, sign in and verify both accounts';
  await registerAndVerify(owner, origin, email, 'Integrated Owner');
  await registerAndVerify(other, origin, 'integrated-other@example.test', 'Independent Owner');
  assert.equal(await owner.locator('html').getAttribute('data-theme'), 'light');
  assert.equal(await other.locator('html').getAttribute('data-theme'), 'dark');
  assert.ok(await other.evaluate(() => document.documentElement.scrollWidth <= innerWidth));

  stage = 'monitor creation, manual and scheduled observations';
  await owner.getByRole('link', { name: 'Open Monitors' }).click();
  await owner.getByRole('button', { name: 'Add monitor' }).click();
  const dialog = owner.getByRole('dialog');
  await dialog.getByLabel(/^Monitor name/).fill('Integrated monitor');
  await dialog.getByLabel(/^Target URL/).fill('https://8.8.8.8/one');
  await dialog.getByRole('button', { name: 'Create monitor' }).click();
  await owner.getByRole('link', { name: 'Integrated monitor' }).click();
  await owner.waitForURL('**/dashboard/monitors/*');
  const details = owner.url();
  const monitorId = new URL(details).pathname.split('/').at(-1);
  await owner.getByRole('button', { name: 'Check Now' }).click();
  await owner.getByRole('region', { name: 'Manual check result' }).getByText('UP', { exact: true }).waitFor();
  startMonitorScheduler();
  for (let index = 0; index < 160; index += 1) {
    const { rowCount } = await db.query("SELECT 1 FROM public.monitor_checks WHERE monitor_id = $1 AND source = 'SCHEDULED'", [monitorId]);
    if (rowCount) break;
    if (index === 159) assert.fail('Expected a persisted scheduled observation.');
    await delay(25);
  }
  await stopMonitorScheduler();
  await db.query(`INSERT INTO public.monitor_checks
    (monitor_id, target_revision, source, outcome, status_code, response_time_ms, duration_ms, checked_at)
    SELECT $1, 1, 'SCHEDULED', 'UP', 200, 0, 1, clock_timestamp() - n * INTERVAL '1 minute'
    FROM generate_series(1, 22) n`, [monitorId]);
  await other.goto(details);
  await other.getByRole('button', { name: 'Retry loading monitor' }).waitFor();
  assert.equal(await other.getByRole('heading', { name: 'Integrated monitor' }).count(), 0);
  await owner.goto(origin + '/dashboard');
  await owner.getByRole('link', { name: 'Integrated monitor' }).click();
  const history = owner.getByRole('region', { name: 'Check History' });
  stage = 'history paging, edit, pause and resume';
  await history.getByLabel('Source').selectOption('SCHEDULED');
  await history.getByRole('button', { name: 'Next' }).click();
  await history.getByRole('button', { name: 'Previous' }).click();
  await owner.getByRole('button', { name: 'Edit' }).click();
  await dialog.getByLabel(/^Target URL/).fill('https://8.8.8.8/two');
  await dialog.getByRole('button', { name: 'Save changes' }).click();
  await history.getByText(/No checks match these filters/).waitFor();
  await history.getByLabel('Target revision').selectOption('all');
  await history.getByText('Previous target', { exact: true }).first().waitFor();
  await owner.getByRole('button', { name: 'Pause' }).click();
  await owner.getByRole('button', { name: 'Resume' }).click();
  await owner.getByRole('button', { name: 'Pause' }).waitFor();

  stage = 'settings, cross-tab revocation and new sign-in';
  const sibling = await desktop.newPage();
  await sibling.goto(origin + '/dashboard/settings');
  await sibling.getByRole('heading', { name: 'Settings', level: 1 }).waitFor();
  await owner.getByRole('link', { name: 'Settings' }).click();
  await owner.getByLabel(/^Full name/).fill('Renamed Owner');
  await owner.getByRole('button', { name: 'Save profile' }).click();
  await sibling.getByLabel('Account menu').getByText('Renamed Owner').waitFor();
  await owner.getByLabel(/^Current password/).fill(oldPassword);
  await owner.getByLabel(/^New password/).fill(newPassword);
  await owner.getByLabel(/^Confirm new password/).fill(newPassword);
  await owner.getByRole('button', { name: 'Change password' }).click();
  await sibling.waitForURL('**/login');
  await login(owner, email, newPassword);
  await owner.getByRole('heading', { name: 'Overview', exact: true, level: 1 }).waitFor();

  stage = 'delete and verify cascade';
  await owner.goto(details);
  await owner.getByRole('button', { name: 'Delete', exact: true }).click();
  await dialog.getByRole('button', { name: 'Delete permanently' }).click();
  await owner.getByRole('heading', { name: 'Monitors', exact: true }).waitFor();
  const { rowCount } = await db.query('SELECT 1 FROM public.monitor_checks WHERE monitor_id = $1', [monitorId]);
  assert.equal(rowCount, 0);
  const { rows } = await db.query('SELECT id FROM public.monitors WHERE id = $1', [monitorId]);
  assert.deepEqual(rows, []);
  console.log('Integrated browser journey passed with two accounts, cross-tab revocation, 1440/375 px and both themes.');
} catch (error) {
  console.error('Integrated browser verification failed at ' + stage + ' (' + error.name + ').');
  console.error(error.stack?.match(/integrated-browser\.live\.js:\d+:\d+/)?.[0] ?? '');
  process.exitCode = 1;
} finally {
  await stopMonitorScheduler();
  await browser?.close();
  await vite?.close();
  await stopMonitorLive();
  nodemailer.createTransport = originalMail;
  await closeDatabasePool();
}
