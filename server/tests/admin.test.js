import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { beforeEach, expect, it, vi } from 'vitest';
import app from '../src/app.js';
import { signAccessToken } from '../src/utils/token.js';

const query = vi.hoisted(() => vi.fn());
vi.mock('../src/config/env.js', () => ({ env: {
  NODE_ENV: 'test', LOG_LEVEL: 'silent', ACCESS_TOKEN_SECRET: '28'.repeat(32), MAX_ACTIVE_MONITORS_GLOBAL: 73,
} }));
vi.mock('../src/db/index.js', () => ({
  getPool: () => ({ query }), verifyDatabaseConnection: vi.fn(),
}));

const admin = { id: randomUUID(), isEmailVerified: true, role: 'ADMIN' };
const cookie = 'accessToken=' + signAccessToken(admin.id, randomUUID());
const read = (path) => request(app).get('/api/v1/admin/' + path);
beforeEach(() => query.mockReset().mockResolvedValue({ rows: [admin] }));

it.each(['stats', 'users', 'monitors', 'settings'])('requires a current verified administrator for %s', async (path) => {
  await read(path).expect(401);
  for (const user of [{ ...admin, role: 'USER' }, { ...admin, isEmailVerified: false }]) {
    query.mockResolvedValueOnce({ rows: [user] });
    await read(path).set('Cookie', cookie).expect(403);
  }
  expect(query).toHaveBeenCalledTimes(2);
});

it('uses the configured capacity and never caches admin statistics', async () => {
  query.mockResolvedValueOnce({ rows: [admin] }).mockResolvedValueOnce({ rows: [{ activeMonitors: 5 }] });
  const result = await read('stats').set('Cookie', cookie).expect(200);
  expect(result.headers['cache-control']).toBe('no-store');
  expect(result.body.data).toEqual({ activeMonitors: 5, activeMonitorLimit: 73 });
});

it.each(['limit=1.5', 'limit=02', 'status=ACTIVE', 'search=a&search=b', 'cursor=AA', 'email=private'])(
  'rejects invalid list input %s before reading accounts', async (queryString) => {
    await read('users?' + queryString).set('Cookie', cookie).expect(400);
    expect(query).toHaveBeenCalledOnce();
  },
);

it('binds search literally and fetches the page with a single aggregate query', async () => {
  query.mockResolvedValueOnce({ rows: [admin] }).mockResolvedValueOnce({ rows: [] });
  const response = await read('users').set('Cookie', cookie)
    .query({ status: 'active', search: '  Private%_  ', limit: 5 }).expect(200);
  expect(query).toHaveBeenCalledTimes(2);
  const [sql, params] = query.mock.lastCall;
  expect(sql).not.toContain('Private');
  expect(params).toEqual([false, 'Private%_', null, null, 6]);
  expect(response.body.data).toEqual({ users: [], pagination: { limit: 5, hasMore: false, nextCursor: null } });
});
