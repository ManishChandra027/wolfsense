// Run against a fresh migrated disposable database with fake SMTP.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import nodemailer from 'nodemailer';
import request from 'supertest';
import { env } from '../src/config/env.js';
import { closeDatabasePool, getPool } from '../src/db/index.js';
import { verifyAccessToken } from '../src/utils/token.js';

const target = new URL(env.DATABASE_URL);
assert.ok(env.NODE_ENV === 'test' && target.hostname === '127.0.0.1' &&
  target.pathname === '/wolfsense_settings_test' && target.port === process.env.WOLFSENSE_SETTINGS_TEST_PORT &&
  target.port && !target.search && !target.hash && env.SMTP_HOST === 'smtp.example.test',
'Use an explicitly identified disposable settings database and fake SMTP.');

const mail = [];
const originalTransport = nodemailer.createTransport;
nodemailer.createTransport = () => ({
  async sendMail(message) {
    mail.push({ to: message.to.address, subject: message.subject, code: /\b[0-9]{6}\b/.exec(message.text)?.[0] });
    if (message.subject.includes('password changed')) throw new Error('Fake notification rejection');
    return { accepted: [message.to.address] };
  },
});
const { default: app } = await import('../src/app.js');
const db = getPool();
const oldPassword = 'disposable original password';
const newPassword = '  disposable replacement 🐺 password  ';
const resetPassword = 'disposable reset password';
const csrf = 'X-CSRF-Protection';
let stage = 'database identity';

function post(action, body = {}, cookies) {
  const call = request(app).post('/api/v1/auth/' + action).set(csrf, '1').send(body);
  if (cookies) call.set('Cookie', cookies);
  return call;
}
const login = (user, password = oldPassword) => post('login', { email: user.email, password });
const change = (cookies) => post('change-password', { currentPassword: oldPassword, newPassword }, cookies);
const me = (cookies) => request(app).get('/api/v1/auth/me').set('Cookie', cookies);
const cookiePair = (response) => response.headers['set-cookie'].map((value) => value.split(';', 1)[0]).join('; ');
const patchProfile = (cookies, fullName) => request(app).patch('/api/v1/auth/profile').set(csrf, '1').set('Cookie', cookies).send({ fullName });

async function account(label) {
  const email = label + '@example.test';
  const { body: { data: { user } } } = await post('register', { email, fullName: 'Disposable Owner', password: oldPassword }).expect(201);
  await db.query('UPDATE public.users SET email_verified_at = now() WHERE id = $1', [user.id]);
  return { ...user, cookies: cookiePair(await login(user).expect(200)) };
}

async function resetCookie(user) {
  await post('forgot-password', { email: user.email }).expect(202);
  const { code } = mail.findLast((message) => message.to === user.email && message.code);
  return cookiePair(await post('verify-reset-otp', { email: user.email, otp: code }).expect(200));
}

async function inUserLock(userId, work) {
  const blocker = await db.connect();
  try {
    await blocker.query('BEGIN');
    await blocker.query('SELECT id FROM public.users WHERE id = $1 FOR NO KEY UPDATE', [userId]);
    return await work(() => blocker.query('COMMIT'));
  } finally {
    await blocker.query('ROLLBACK');
    blocker.release();
  }
}

async function waitForUserLocks(count) {
  for (let attempt = 0; attempt < 150; attempt += 1) {
    const { rows: [{ waiting }] } = await db.query(`SELECT count(*)::int AS waiting FROM pg_stat_activity
      WHERE datname = current_database() AND wait_event_type = 'Lock'
        AND query LIKE '%FROM public.users WHERE id = $1 FOR NO KEY UPDATE%'`);
    if (waiting >= count) return;
    await delay(20);
  }
  assert.fail('The expected concurrent credential requests did not reach the user lock.');
}

async function browserChecks(owner, other) {
  const { chromium } = await import(pathToFileURL(process.env.WOLFSENSE_BROWSER_MODULE).href);
  const { createServer } = await import('../../client/node_modules/vite/dist/node/index.js');
  const server = app.listen(0, '127.0.0.1');
  let browser, vite;
  try {
    await once(server, 'listening');
    vite = await createServer({
      root: fileURLToPath(new URL('../../client/', import.meta.url)), logLevel: 'error',
      server: { host: '127.0.0.1', port: 0, strictPort: true,
        proxy: { '^/api(?:/|\\?|$)': { target: 'http://127.0.0.1:' + server.address().port } } },
    });
    await vite.listen();
    const origin = 'http://127.0.0.1:' + vite.httpServer.address().port;
    env.AUTH_TRUSTED_ORIGINS.push(origin);
    browser = await chromium.launch({ executablePath: process.env.WOLFSENSE_BROWSER_EXECUTABLE });
    for (const width of [1024, 768, 375, 1440]) {
      stage = 'browser ' + width + ' px';
      const colorScheme = width === 375 ? 'dark' : 'light';
      const context = await browser.newContext({ viewport: { width, height: 900 }, colorScheme });
      try {
        const setCookies = (cookies) => context.addCookies(cookies.split('; ').map((part) => {
          const [name, value] = part.split('=');
          return { name, value, domain: '127.0.0.1', path: name === 'accessToken' ? '/api/v1' : '/api/v1/auth', httpOnly: true };
        }));
        await setCookies(owner.cookies);
        const page = await context.newPage();
        const url = origin + '/dashboard/settings';
        await page.goto(url);
        const profile = page.getByRole('region', { name: 'Profile' });
        await profile.getByText(owner.email, { exact: true }).waitFor();
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
        assert.equal(await page.locator('html').getAttribute('data-theme'), colorScheme);
        const appearance = page.getByRole('region', { name: 'Appearance' });
        await appearance.getByText(colorScheme === 'dark' ? 'Light' : 'Dark', { exact: true }).click();
        assert.equal(await page.locator('html').getAttribute('data-theme'), colorScheme === 'dark' ? 'light' : 'dark');
        assert.ok(await page.getByRole('banner').getByRole('radio', { name: colorScheme === 'dark' ? 'Light' : 'Dark' }).isChecked());
        if (width === 1440) {
          stage = 'browser account switching, profile synchronization and password revocation';
          const sibling = await context.newPage();
          await sibling.goto(url);
          await sibling.getByRole('region', { name: 'Profile' }).getByText(owner.email).waitFor();
          await profile.getByLabel('Full name').fill('Synchronized Owner');
          await profile.getByRole('button', { name: 'Save profile' }).click();
          await page.getByLabel('Account menu').getByText('Synchronized Owner', { exact: true }).waitFor();
          await sibling.getByLabel('Account menu').getByText('Synchronized Owner', { exact: true }).waitFor();
          const security = page.getByRole('region', { name: 'Security' });
          await security.getByLabel(/^Current password/).fill(oldPassword);
          await security.getByLabel(/^New password/).fill(newPassword);
          await security.getByLabel(/^Confirm new password/).fill(newPassword);
          await security.getByRole('button', { name: 'Change password' }).click();
          await page.waitForURL('**/login');
          await sibling.waitForURL('**/login');
          await setCookies(other.cookies);
          await page.goto(url);
          await profile.getByText(other.email).waitFor();
          // Replace the shared cookie silently while the tab still displays the previous account.
          const fresh = cookiePair(await login(owner, newPassword).expect(200));
          await setCookies(fresh);
          let profileRequests = 0;
          page.on('request', (entry) => { if (entry.method() === 'PATCH' && entry.url().endsWith('/profile')) profileRequests += 1; });
          await profile.getByLabel('Full name').fill('Wrong Account Name');
          await profile.getByRole('button', { name: 'Save profile' }).click();
          await profile.getByText(owner.email).waitFor();
          assert.equal(profileRequests, 0);
        }
      } finally { await context.close(); }
    }
    console.log('Settings browser passed at 1440, 1024, 768 and 375 px with theme and cross-tab checks.');
  } finally {
    await browser?.close();
    await vite?.close();
    await new Promise((resolve) => server.close(resolve));
  }
}

try {
  const { rows: [identity] } = await db.query(`SELECT current_database() AS name, inet_server_port() AS port,
    (SELECT count(*)::int FROM public.pgmigrations) AS migrations,
    NOT EXISTS (SELECT 1 FROM public.users) AS empty`);
  assert.deepEqual(identity, { name: 'wolfsense_settings_test', port: Number(target.port), migrations: 11, empty: true });

  stage = 'profile persistence and account boundaries';
  const owner = await account('owner');
  const other = await account('other');
  await db.query(`INSERT INTO public.monitors (user_id, name, target_url, is_active, next_check_at)
    VALUES ($1, 'Fixture', 'https://example.test', false, NULL)`, [owner.id]);
  const monitors = () => db.query('SELECT * FROM public.monitors');
  const monitorBefore = (await monitors()).rows;
  await patchProfile(owner.cookies, '  Updated Owner  ').expect(200);
  assert.equal((await me(owner.cookies).expect(200)).body.data.user.fullName, 'Updated Owner');
  assert.equal((await me(other.cookies).expect(200)).body.data.user.fullName, other.fullName);
  assert.deepEqual((await monitors()).rows, monitorBefore);

  stage = 'password change, revocation and invalidated reset credential';
  const second = cookiePair(await login(owner).expect(200));
  const reset = await resetCookie(owner);
  let rotated;
  await inUserLock(owner.id, async (release) => {
    const pendingChange = change(owner.cookies).expect(200).expect('Cache-Control', 'no-store').then((response) => response);
    await waitForUserLocks(1);
    rotated = cookiePair(await post('refresh', {}, second).expect(200));
    const pendingReset = post('reset-password', { newPassword: resetPassword }, reset).expect(401).then((response) => response);
    await waitForUserLocks(2);
    await release();
    await Promise.all([pendingChange, pendingReset]);
  });
  for (const cookies of [owner.cookies, second, rotated]) {
    await me(cookies).expect(401);
    await post('refresh', {}, cookies).expect(401);
  }
  await post('reset-password', { newPassword: resetPassword }, reset).expect(401);
  await login(owner).expect(401);
  await login(owner, newPassword).expect(200);
  await me(other.cookies).expect(200);

  stage = 'commit rollback preserves password, session and reset credential';
  const rollback = await account('rollback');
  const rollbackReset = await resetCookie(rollback);
  await db.query(`CREATE FUNCTION settings_commit_failure() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN RAISE EXCEPTION 'disposable failure'; END; $$;
    CREATE CONSTRAINT TRIGGER settings_commit_failure AFTER UPDATE OF revoked_at ON public.auth_sessions
      DEFERRABLE INITIALLY DEFERRED FOR EACH ROW WHEN (NEW.revoked_at IS NOT NULL)
      EXECUTE FUNCTION settings_commit_failure()`);
  try { await change(rollback.cookies).expect(500); } finally {
    await db.query('DROP TRIGGER settings_commit_failure ON public.auth_sessions; DROP FUNCTION settings_commit_failure()');
  }
  await me(rollback.cookies).expect(200);
  await login(rollback, newPassword).expect(401);
  await login(rollback).expect(200);
  await post('reset-password', { newPassword: resetPassword }, rollbackReset).expect(200);

  stage = 'concurrent same-credential updates';
  const parallel = await account('parallel');
  await inUserLock(parallel.id, async (release) => {
    const pending = [change(parallel.cookies).then((response) => response), change(parallel.cookies).then((response) => response)];
    await waitForUserLocks(2);
    await release();
    assert.deepEqual((await Promise.all(pending)).map(({ status }) => status).sort(), [200, 401]);
  });

  stage = 'password reset and password change serialization';
  const recovering = await account('recovering');
  const recover = await resetCookie(recovering);
  await inUserLock(recovering.id, async (release) => {
    const reset = post('reset-password', { newPassword: resetPassword }, recover).then((response) => response);
    await waitForUserLocks(1);
    const stale = change(recovering.cookies).then((response) => response);
    await waitForUserLocks(2);
    await release();
    assert.equal((await reset).status, 200);
    assert.equal((await stale).status, 401);
  });
  await login(recovering, resetPassword).expect(200);
  await login(recovering, newPassword).expect(401);

  stage = 'password change and stale login serialization';
  const racing = await account('racing');
  await inUserLock(racing.id, async (release) => {
    const winning = change(racing.cookies).then((response) => response);
    await waitForUserLocks(1);
    const stale = login(racing).then((response) => response);
    await waitForUserLocks(2);
    await release();
    assert.equal((await winning).status, 200);
    assert.equal((await stale).status, 401);
  });
  await login(racing, newPassword).expect(200);

  stage = 'login-first session is revoked by the waiting password change';
  const loginFirst = await account('login-first');
  await inUserLock(loginFirst.id, async (release) => {
    const signingIn = login(loginFirst).expect(200).then((response) => response);
    await waitForUserLocks(1);
    const changing = change(loginFirst.cookies).expect(200).then((response) => response);
    await waitForUserLocks(2);
    await release();
    const [session] = await Promise.all([signingIn, changing]);
    const cookies = cookiePair(session);
    await me(cookies).expect(401);
    await post('refresh', {}, cookies).expect(401);
  });

  stage = 'session invalidation after middleware authentication';
  const goingAway = await account('going-away');
  const access = goingAway.cookies.split('; ')[0].slice('accessToken='.length);
  const { sessionId } = verifyAccessToken(access);
  await inUserLock(goingAway.id, async (release) => {
    const pending = change(goingAway.cookies).then((response) => response);
    await waitForUserLocks(1);
    await db.query('UPDATE public.auth_sessions SET expires_at = clock_timestamp() WHERE id = $1', [sessionId]);
    await release();
    assert.equal((await pending).status, 401);
  });
  await login(goingAway).expect(200);
  assert.ok(mail.some(({ subject }) => subject.includes('password changed')));
  console.log('Settings PostgreSQL passed profile, rollback, revocation, recovery invalidation and credential races.');

  if (process.env.WOLFSENSE_BROWSER_MODULE) {
    const responsive = await account('responsive');
    const browserOwner = await account('browser');
    await browserChecks(browserOwner, responsive);
  }
} catch (error) {
  console.error('Settings live verification failed at ' + stage + ' (' + (error.code ?? error.name) + ').');
  console.error(error.stack?.match(/account-settings\.live\.js:\d+:\d+/)?.[0] ?? '');
  process.exitCode = 1;
} finally {
  nodemailer.createTransport = originalTransport;
  await closeDatabasePool();
}
