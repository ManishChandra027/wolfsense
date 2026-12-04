import { afterEach, beforeEach, expect, it, vi } from 'vitest';

vi.mock('dotenv', () => ({ default: { config: () => ({}) } }));

beforeEach(() => {
  vi.resetModules();
  vi.stubEnv('NODE_ENV', 'test');
  vi.stubEnv('PORT', undefined);
  vi.stubEnv('LOG_LEVEL', undefined);
});

afterEach(() => vi.unstubAllEnvs());

it.each(['postgres', 'postgresql'])('accepts a %s URL', async (protocol) => {
  const url = `${protocol}://wolfsense_app:test%40password@localhost:5432/wolfsense`;
  vi.stubEnv('DATABASE_URL', url);

  const { env } = await import('../src/config/env.js');
  expect(env).toEqual({ NODE_ENV: 'test', PORT: 5000, DATABASE_URL: url, LOG_LEVEL: 'info' });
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
