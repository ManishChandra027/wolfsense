// Run only against a fresh migrated disposable database. The test fixture never contacts targets.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { registerHooks } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import request from 'supertest';
import { env } from '../src/config/env.js';
import { closeDatabasePool, getPool } from '../src/db/index.js';

const target = new URL(env.DATABASE_URL);
const databaseName = 'wolfsense_manual_check_test';
assert.ok(env.NODE_ENV === 'test' && env.MONITOR_EXECUTION_ENABLED && target.hostname === '127.0.0.1' &&
  target.pathname === '/' + databaseName && target.port && !target.search && !target.hash &&
  target.port === process.env.WOLFSENSE_MANUAL_CHECK_TEST_PORT, 'Use the explicitly identified enabled test database.');

const up = { outcome: 'UP', statusCode: 200, responseTimeMs: 22, durationMs: 22,
  failureCode: null, checkedAt: '2026-12-06T00:00:00.000Z' };
const waits = new Map();
const engineCalls = [];
globalThis.wolfSenseManualCheckFixture = (url) => {
  engineCalls.push(url);
  const pending = waits.get(url);
  if (pending) {
    pending.started.resolve();
    return pending.result.promise;
  }
  return url.endsWith('/down') ? { ...up, outcome: 'DOWN', statusCode: 500, failureCode: 'HTTP_STATUS_ERROR' } : up;
};
const fixture = 'data:text/javascript,' + encodeURIComponent(
  'export const checkMonitorTarget = async (...args) => globalThis.wolfSenseManualCheckFixture(...args);',
);
const hooks = registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === './health-check.service.js' && context.parentURL?.endsWith('/services/manual-check.service.js')) {
      return { url: fixture, shortCircuit: true };
    }
    return nextResolve(specifier, context);
  },
});
const { default: app } = await import('../src/app.js');
hooks.deregister();

const db = getPool();
const base = '/api/v1/monitors';
const dashboard = '/dashboard/monitors';
const execution = (id) => base + '/' + id + '/checks';
const callsFor = (monitor) => engineCalls.filter((url) => url === monitor.targetUrl).length;

async function account(label) {
  const credentials = { email: label + '@example.test', password: 'disposable test password' };
  const signup = await request(app).post('/api/v1/auth/register').set('X-CSRF-Protection', '1')
    .send({ ...credentials, fullName: 'Manual Check Fixture' }).expect(201);
  const { id } = signup.body.data.user;
  await db.query('UPDATE public.users SET email_verified_at = CURRENT_TIMESTAMP WHERE id = $1', [id]);
  const login = await request(app).post('/api/v1/auth/login').set('X-CSRF-Protection', '1').send(credentials).expect(200);
  const cookies = login.headers['set-cookie'].map((value) => value.split(';', 1)[0]);
  return { id, cookies };
}

function api(method, owner, path) {
  return request(app)[method](path).set('Cookie', owner.cookies.join('; ')).set('X-CSRF-Protection', '1');
}

async function monitor(owner, label, suffix) {
  const created = await api('post', owner, base)
    .send({ name: label, targetUrl: 'https://8.8.8.8/' + suffix }).expect(201);
  return created.body.data.monitor;
}

function run(owner, item, id = randomUUID()) {
  return api('post', owner, execution(item.id)).send({ attemptId: id });
}

async function duringCheck(owner, item, change, expected, attemptId = randomUUID()) {
  const pending = { started: Promise.withResolvers(), result: Promise.withResolvers() };
  waits.set(item.targetUrl, pending);
  const response = run(owner, item, attemptId).then((value) => value);
  try {
    await Promise.race([pending.started.promise, response.then(() => assert.fail('The fixture did not reach the engine.'))]);
    await change();
  } finally {
    pending.result.resolve(up);
    await Promise.allSettled([response]);
    waits.delete(item.targetUrl);
  }
  const settled = await response;
  assert.equal(settled.body.code, expected);
  return attemptId;
}

async function browserCheck(owner, desktop, mobile) {
  const playwrightPath = process.env.WOLFSENSE_BROWSER_MODULE;
  const chromePath = process.env.WOLFSENSE_BROWSER_EXECUTABLE;
  if (!playwrightPath || !chromePath) {
    console.log('Browser verification skipped. Supply the optional local browser tooling paths.');
    return;
  }
  const { chromium } = await import(pathToFileURL(playwrightPath).href);
  const { createServer } = await import('../../client/node_modules/vite/dist/node/index.js');
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  let vite, browser;
  try {
    vite = await createServer({
      root: fileURLToPath(new URL('../../client/', import.meta.url)),
      server: { host: '127.0.0.1', port: 0, strictPort: true,
        proxy: { '^/api(?:/|\\?|$)': { target: 'http://127.0.0.1:' + server.address().port } } },
      logLevel: 'error',
    });
    await vite.listen();
    const origin = 'http://127.0.0.1:' + vite.httpServer.address().port;
    env.AUTH_TRUSTED_ORIGINS.push(origin);
    browser = await chromium.launch({ executablePath: chromePath, headless: true });
    for (const [width, item, expected] of [[1440, desktop, 'UP'], [390, mobile, 'DOWN']]) {
      const context = await browser.newContext({
        viewport: { width, height: 900 }, isMobile: width === 390, hasTouch: width === 390,
      });
      try {
        await context.addCookies(owner.cookies.map((cookie) => {
          const split = cookie.indexOf('=');
          return { name: cookie.slice(0, split), value: cookie.slice(split + 1), url: origin };
        }));
        const page = await context.newPage();
        await page.goto(origin + dashboard + '/' + item.id);
        await page.getByRole('heading', { name: item.name }).waitFor();
        await page.getByRole('button', { name: 'Check Now' }).click();
        await page.getByRole('region', { name: 'Manual check result' }).getByText(expected, { exact: true }).waitFor();
        await page.getByRole('heading', { name: 'Manual check result' }).waitFor();
        assert.equal(callsFor(item), 1);
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
        await page.reload();
        await page.getByRole('heading', { name: item.name }).waitFor();
        assert.equal(await page.getByRole('heading', { name: 'Manual check result' }).count(), 0);
        await page.getByRole('button', { name: 'Pause' }).click();
        await page.getByRole('button', { name: 'Resume' }).waitFor();
        await page.getByRole('button', { name: 'Resume' }).click();
        await page.getByRole('button', { name: 'Pause' }).waitFor();
        await page.getByRole('button', { name: 'Delete', exact: true }).click();
        await page.getByRole('dialog').getByText(/permanently deletes its saved check history/).waitFor();
        await page.getByRole('button', { name: 'Cancel' }).click();
      } finally {
        await context.close();
      }
    }
    console.log('Live Chromium through Vite passed Check Now, result rendering, session reload, pause/resume and delete confirmation at 1440px and 390px.');
  } finally {
    await browser?.close();
    await vite?.close();
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
}

let stage = 'disposable database guard';
try {
  const { rows: [identity] } = await db.query(`SELECT current_database() AS name, inet_server_port() AS port,
    (SELECT count(*)::int FROM public.pgmigrations) AS migrations,
    NOT EXISTS (SELECT 1 FROM public.users) AND NOT EXISTS (SELECT 1 FROM public.monitors)
      AND NOT EXISTS (SELECT 1 FROM public.monitor_checks) AS empty`);
  assert.deepEqual(identity, { name: databaseName, port: Number(target.port), migrations: 14, empty: true });
  const owner = await account('owner');
  const other = await account('other');

  stage = 'committed result, cooldown, ownership and duplicate';
  const first = await monitor(owner, 'First check', 'up');
  const attemptId = randomUUID();
  await duringCheck(owner, first, async () => {
    const pending = await run(owner, first, attemptId).expect(409);
    assert.equal(pending.body.code, 'MONITOR_CHECK_IN_PROGRESS');
  }, undefined, attemptId);
  const found = await api('get', owner, execution(first.id) + '/' + attemptId).expect(200);
  assert.equal(found.body.data.check.outcome, 'UP');
  assert.equal((await db.query('SELECT id FROM public.monitor_checks WHERE id = $1', [attemptId])).rowCount, 1);
  await run(owner, first, attemptId).expect(200);
  assert.equal(callsFor(first), 1);
  assert.equal((await run(owner, first).expect(429)).body.code, 'MONITOR_CHECK_COOLDOWN');
  await run(other, first).expect(404);
  await api('get', other, execution(first.id) + '/' + attemptId).expect(404);

  stage = 'stored DOWN, stale target, and deleted monitor';
  const down = await monitor(owner, 'Down check', 'down');
  const downResult = await run(owner, down).expect(201);
  assert.equal(downResult.body.data.check.outcome, 'DOWN');
  assert.equal(downResult.body.data.check.statusCode, 500);
  const stale = await monitor(owner, 'Changing target', 'stale');
  const staleId = await duringCheck(owner, stale, () => api('patch', owner, base + '/' + stale.id)
    .send({ targetUrl: 'https://1.1.1.1/updated' }).expect(200), 'MONITOR_TARGET_CHANGED');
  await api('get', owner, execution(stale.id) + '/' + staleId).expect(404);
  const deleted = await monitor(owner, 'Deleted target', 'delete');
  const deletedId = await duringCheck(owner, deleted,
    () => api('delete', owner, base + '/' + deleted.id).expect(200), 'MONITOR_NOT_FOUND');
  await api('get', owner, execution(deleted.id) + '/' + deletedId).expect(404);
  await api('patch', owner, base + '/' + first.id).send({ targetUrl: 'https://1.1.1.1/updated' }).expect(200);
  assert.equal((await api('get', owner, execution(first.id) + '/' + attemptId).expect(200)).body.data.check.isHistorical, true);

  stage = 'database commit failure without engine replay';
  await db.query(`CREATE FUNCTION fail_manual_check_fixture() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN RAISE EXCEPTION 'private fixture diagnostic'; END; $$;
    CREATE CONSTRAINT TRIGGER fail_manual_check_commit AFTER INSERT ON public.monitor_checks
      DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION fail_manual_check_fixture()`);
  const failed = await monitor(owner, 'Persistence failure', 'commit');
  const failedId = randomUUID();
  assert.equal((await run(owner, failed, failedId).expect(500)).body.code, 'MONITOR_CHECK_PERSISTENCE_FAILED');
  await api('get', owner, execution(failed.id) + '/' + failedId).expect(404);
  assert.equal(callsFor(failed), 1);
  await db.query('DROP TRIGGER fail_manual_check_commit ON public.monitor_checks');
  console.log('Live manual API passed PostgreSQL persistence, duplicate and cooldown enforcement, ownership, stale revision, deletion, and failed commit reconciliation.');

  stage = 'Vite and Chromium integration';
  const browserOwner = await account('browser-owner');
  const desktop = await monitor(browserOwner, 'Desktop monitor', 'desktop');
  const mobile = await monitor(browserOwner, 'Mobile monitor', 'mobile/down');
  await browserCheck(browserOwner, desktop, mobile);
} catch (error) {
  console.error('Manual check verification failed at ' + stage + ' (' + (error.code ?? error.name) + ').');
  const location = error.stack?.match(/manual-check\.live\.js:\d+:\d+/)?.[0];
  if (location) console.error(location);
  process.exitCode = 1;
} finally {
  await closeDatabasePool();
}
