// Run separately against a migrated, disposable wolfsense_monitor_read_test database.
import assert from 'node:assert/strict';
import dns from 'node:dns/promises';
import request from 'supertest';
import { env } from '../src/config/env.js';
import { closeDatabasePool, getPool } from '../src/db/index.js';

const target = new URL(env.DATABASE_URL);
assert.ok(env.NODE_ENV === 'test' && target.hostname === '127.0.0.1' &&
  target.pathname === '/wolfsense_monitor_read_test' && target.port && !target.search && !target.hash &&
  target.port === process.env.WOLFSENSE_MONITOR_READ_TEST_PORT, 'Use the explicitly identified disposable test database.');

const nativeResolver = dns.Resolver;
let resolverCalls = 0;
dns.Resolver = class ForbiddenResolver {
  constructor() {
    resolverCalls += 1;
    throw new Error('Monitor reads must not resolve stored targets.');
  }
};

const { default: app } = await import('../src/app.js');
const db = getPool();
const path = '/api/v1/monitors';
const storedUrl = 'https://offline.example.test/ready';

function postAuth(action) {
  return request(app).post(`/api/v1/auth/${action}`).set('X-CSRF-Protection', '1');
}

async function account(label, verified = true) {
  const credentials = { email: `${label}@example.test`, password: 'disposable monitor login password' };
  const signup = await postAuth('register').send({ ...credentials, fullName: 'Monitor Reader' }).expect(201);
  const { id } = signup.body.data.user;
  if (verified) await db.query('UPDATE public.users SET email_verified_at = CURRENT_TIMESTAMP WHERE id = $1', [id]);
  const login = await postAuth('login').send(credentials).expect(200);
  const cookie = login.headers['set-cookie'][0].split(';', 1)[0];
  assert.ok(cookie.startsWith('accessToken='));
  return { id, cookie };
}

async function seedMonitor(owner, tail, createdAt, isActive = true) {
  const id = `00000000-0000-4000-8000-${String(tail).padStart(12, '0')}`;
  await db.query(`
    INSERT INTO public.monitors (id, user_id, name, target_url, created_at, updated_at, is_active, next_check_at)
    VALUES ($1, $2, $3, $4, $5, $5, $6, CASE WHEN $6 THEN statement_timestamp() END)
  `, [id, owner.id, 'Shared configuration', storedUrl, createdAt, isActive]);
  return id;
}

function get(owner, suffix = '') {
  return request(app).get(path + suffix).set('Cookie', owner.cookie);
}

async function list(owner, options = {}) {
  const response = await get(owner).query(options).expect(200);
  assert.equal(response.headers['cache-control'], 'no-store');
  return response.body.data;
}

async function remainingIds(owner, firstPage, limit) {
  const ids = firstPage.monitors.map((monitor) => monitor.id);
  let { hasMore, nextCursor } = firstPage.pagination;
  while (hasMore && ids.length <= 20) {
    assert.ok(nextCursor);
    const { monitors, pagination } = await list(owner, { limit, cursor: nextCursor });
    assert.ok(monitors.length > 0);
    ids.push(...monitors.map((monitor) => monitor.id));
    ({ hasMore, nextCursor } = pagination);
  }
  assert.equal(hasMore, false);
  assert.equal(nextCursor, null);
  assert.equal(new Set(ids).size, ids.length);
  return ids;
}

let stage = 'disposable database identity';
try {
  const { rows: [identity] } = await db.query(`
    SELECT current_database() AS name, inet_server_port() AS port,
      (SELECT count(*)::int FROM public.pgmigrations) AS migrations,
      (SELECT count(*)::int FROM public.users) AS users,
      (SELECT count(*)::int FROM public.monitors) AS monitors
  `);
  assert.deepEqual(identity, { name: 'wolfsense_monitor_read_test', port: Number(target.port), migrations: 15, users: 0, monitors: 0 });

  stage = 'authenticated fixtures';
  const owner = await account('read-owner');
  const other = await account('other-read-owner');
  const empty = await account('empty-read-owner');
  const unverified = await account('unverified-read-owner', false);

  // Higher UUIDs deliberately appear on older timestamps within the same millisecond.
  const tiedLow = await seedMonitor(owner, 3, '2026-12-01T00:00:00.123456Z');
  const newest = await seedMonitor(owner, 1, '2026-12-01T00:00:00.123999Z', false);
  const tiedHigh = await seedMonitor(owner, 5, '2026-12-01T00:00:00.123456Z', false);
  const second = await seedMonitor(owner, 2, '2026-12-01T00:00:00.123911Z');
  const older = await seedMonitor(owner, 6, '2026-12-01T00:00:00.122001Z');
  const oldest = await seedMonitor(owner, 4, '2026-12-01T00:00:00.121999Z', false);
  const otherNewer = await seedMonitor(other, 7, '2026-12-01T00:00:00.123999Z');
  const otherOlder = await seedMonitor(other, 8, '2026-12-01T00:00:00.123111Z', false);
  const expected = [newest, second, tiedHigh, tiedLow, older, oldest];

  stage = 'owner-scoped list, detail, and active filters';
  const fullList = await list(owner);
  assert.deepEqual(fullList.monitors.map(({ id }) => id), expected);
  assert.deepEqual((await list(other)).monitors.map(({ id }) => id), [otherNewer, otherOlder]);
  assert.deepEqual((await list(owner, { isActive: 'true' })).monitors.map(({ id }) => id), [second, tiedLow, older]);
  assert.deepEqual((await list(owner, { isActive: 'false' })).monitors.map(({ id }) => id), [newest, tiedHigh, oldest]);
  assert.deepEqual(await list(empty), { usage: { used: 0, limit: env.MAX_MONITORS_PER_USER }, monitors: [], pagination: { limit: 10, hasMore: false, nextCursor: null } });
  const detail = await get(owner, `/${second}`).expect(200);
  assert.equal(detail.headers['cache-control'], 'no-store');
  assert.deepEqual(detail.body.data.monitor, {
    id: second, name: 'Shared configuration', targetUrl: storedUrl, intervalSeconds: 300, isActive: true, pausedByAdmin: false, targetRevision: 1,
    createdAt: '2026-12-01T00:00:00.123Z', updatedAt: '2026-12-01T00:00:00.123Z',
  });
  for (const id of [otherOlder, '00000000-0000-4000-8000-000000000099']) {
    const denied = await get(owner, `/${id}`).expect(404);
    assert.deepEqual(denied.body, {
      success: false, message: 'Monitor not found.', code: 'MONITOR_NOT_FOUND', requestId: denied.headers['x-request-id'],
    });
  }
  const blocked = await get(unverified).expect(403);
  assert.equal(blocked.body.code, 'EMAIL_NOT_VERIFIED');

  stage = 'exact timestamp and UUID keyset traversal';
  const first = await list(owner, { limit: 2 });
  const cursor = first.pagination.nextCursor;
  assert.deepEqual(JSON.parse(Buffer.from(cursor, 'base64url').toString()), {
    v: 1, createdAt: '2026-12-01T00:00:00.123911Z', id: second, isActive: null,
  });
  assert.deepEqual(await remainingIds(owner, first, 2), expected);
  const splitTie = await list(owner, { limit: 3 });
  assert.equal(splitTie.monitors.at(-1).id, tiedHigh);
  assert.deepEqual(await remainingIds(owner, splitTie, 3), expected);
  const otherPage = await list(other, { limit: 2, cursor });
  assert.deepEqual(otherPage.monitors.map(({ id }) => id), [otherOlder]);
  const malformed = await get(owner).query({ cursor: 'not JSON' }).expect(400);
  assert.equal(malformed.body.code, 'INVALID_MONITOR_CURSOR');
  const mismatch = await get(owner).query({ cursor, isActive: 'false' }).expect(400);
  assert.equal(mismatch.body.code, 'INVALID_MONITOR_CURSOR');

  stage = 'insertion between pages and health';
  const inserted = await seedMonitor(owner, 9, '2026-12-01T00:00:00.124000Z');
  assert.deepEqual(await remainingIds(owner, first, 2), expected);
  assert.deepEqual((await list(owner, { limit: 2 })).monitors.map(({ id }) => id), [inserted, newest]);
  await request(app).get('/api/v1/health').expect(200);
  await request(app).get('/api/v1/ready').expect(200);
  assert.equal(resolverCalls, 0);
  console.log('Live monitor reads passed owner isolation, filters, no-DNS reads, exact microsecond and UUID traversal, insertion boundary, and health/readiness.');
} catch (error) {
  console.error(`Monitor read verification failed at ${stage} (${error.code ?? error.name}).`);
  process.exitCode = 1;
} finally {
  dns.Resolver = nativeResolver;
  await closeDatabasePool();
}
