import { randomBytes } from 'node:crypto';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

vi.mock('dotenv', () => ({ default: { config: () => ({}) } }));

const testSecret = randomBytes(32).toString('hex');

beforeEach(() => {
  vi.resetModules();
  vi.stubEnv('NODE_ENV', 'test');
  vi.stubEnv('PORT', undefined);
  vi.stubEnv('LOG_LEVEL', undefined);
  vi.stubEnv('ACCESS_TOKEN_SECRET', testSecret);
  vi.stubEnv('AUTH_TRUSTED_ORIGINS', undefined);
});

afterEach(() => vi.unstubAllEnvs());

it.each(['postgres', 'postgresql'])('accepts a %s URL', async (protocol) => {
  const url = `${protocol}://wolfsense_app:test%40password@localhost:5432/wolfsense`;
  vi.stubEnv('DATABASE_URL', url);

  const { env } = await import('../src/config/env.js');
  expect(env).toMatchObject({
    NODE_ENV: 'test', PORT: 5000, DATABASE_URL: url, LOG_LEVEL: 'info', ACCESS_TOKEN_SECRET: testSecret,
  });
  expect(env.AUTH_TRUSTED_ORIGINS).toContain('http://localhost:5173');
});

it('rejects an invalid LOG_LEVEL without including its value', async () => {
  vi.stubEnv('DATABASE_URL', 'postgresql://localhost/wolfsense');
  vi.stubEnv('LOG_LEVEL', 'private-invalid-value');

  await expect(import('../src/config/env.js')).rejects.toThrow(
    /^Invalid server configuration\. Check LOG_LEVEL\.$/,
  );
});

it.each([
  ['missing', undefined],
  ['non-PostgreSQL', 'https://app:private@localhost/wolfsense'],
  ['missing database', 'postgresql://localhost/'],
  ['malformed encoding', 'postgresql://app:private%ZZ@localhost/wolfsense'],
])('rejects a %s DATABASE_URL without leaking its value', async (_label, url) => {
  vi.stubEnv('DATABASE_URL', url);

  await expect(import('../src/config/env.js')).rejects.toThrow(
    /^Invalid server configuration\. Check DATABASE_URL\.$/,
  );
});

it.each([undefined, 'private-invalid-value'])('requires a correctly encoded JWT signing secret', async (secret) => {
  vi.stubEnv('DATABASE_URL', 'postgresql://localhost/wolfsense');
  vi.stubEnv('ACCESS_TOKEN_SECRET', secret);

  await expect(import('../src/config/env.js')).rejects.toThrow(
    /^Invalid server configuration\. Check ACCESS_TOKEN_SECRET\.$/,
  );
});

it.each([undefined, 'http://localhost:5173'])('requires explicit HTTPS browser origins in production', async (origins) => {
  vi.stubEnv('NODE_ENV', 'production');
  vi.stubEnv('DATABASE_URL', 'postgresql://localhost/wolfsense');
  vi.stubEnv('AUTH_TRUSTED_ORIGINS', origins);

  await expect(import('../src/config/env.js')).rejects.toThrow(
    /^Invalid server configuration\. Check AUTH_TRUSTED_ORIGINS\.$/,
  );
});

it('reads exact explicitly configured origins in production', async () => {
  vi.stubEnv('NODE_ENV', 'production');
  vi.stubEnv('DATABASE_URL', 'postgresql://localhost/wolfsense');
  vi.stubEnv('AUTH_TRUSTED_ORIGINS', 'https://app.example.test, https://api.example.test');

  const { env } = await import('../src/config/env.js');
  expect(env.AUTH_TRUSTED_ORIGINS).toEqual(['https://app.example.test', 'https://api.example.test']);
});
