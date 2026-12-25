import { randomBytes } from 'node:crypto';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

vi.mock('dotenv', () => ({ default: { config: () => ({}) } }));

const testSecret = randomBytes(32).toString('hex');
const exampleMail = {
  SMTP_HOST: 'smtp.example.test', SMTP_PORT: '587', SMTP_SECURE: 'false',
  SMTP_USER: 'test-user', SMTP_PASS: 'test-password', SMTP_FROM: 'mail@example.test',
  OTP_HMAC_SECRET: randomBytes(32).toString('hex'),
};

function configureMail(overrides = {}) {
  for (const [key, value] of Object.entries({ ...exampleMail, ...overrides })) vi.stubEnv(key, value);
}

beforeEach(() => {
  vi.resetModules();
  vi.stubEnv('NODE_ENV', 'test');
  vi.stubEnv('PORT', undefined);
  vi.stubEnv('MAX_MONITORS_PER_USER', undefined);
  vi.stubEnv('MAX_ACTIVE_MONITORS_GLOBAL', undefined);
  vi.stubEnv('LOG_LEVEL', undefined);
  vi.stubEnv('ACCESS_TOKEN_SECRET', testSecret);
  vi.stubEnv('AUTH_TRUSTED_ORIGINS', undefined);
  vi.stubEnv('MONITOR_EXECUTION_ENABLED', undefined);
  vi.stubEnv('MONITOR_PRODUCTION_EGRESS_CONFIRMED', undefined);
  vi.stubEnv('MONITOR_SCHEDULER_ENABLED', undefined);
  for (const key of Object.keys(exampleMail)) vi.stubEnv(key, undefined);
});

afterEach(() => vi.unstubAllEnvs());

it.each(['postgres', 'postgresql'])('accepts a %s URL', async (protocol) => {
  const url = `${protocol}://wolfsense_app:test%40password@localhost:5432/wolfsense`;
  vi.stubEnv('DATABASE_URL', url);

  const { env } = await import('../src/config/env.js');
  expect(env).toMatchObject({
    MAX_MONITORS_PER_USER: 2, MAX_ACTIVE_MONITORS_GLOBAL: 20,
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
  configureMail();
  vi.stubEnv('NODE_ENV', 'production');
  vi.stubEnv('DATABASE_URL', 'postgresql://localhost/wolfsense');
  vi.stubEnv('AUTH_TRUSTED_ORIGINS', origins);

  await expect(import('../src/config/env.js')).rejects.toThrow(
    /^Invalid server configuration\. Check AUTH_TRUSTED_ORIGINS\.$/,
  );
});

it('reads exact explicitly configured origins in production', async () => {
  configureMail();
  vi.stubEnv('NODE_ENV', 'production');
  vi.stubEnv('DATABASE_URL', 'postgresql://localhost/wolfsense');
  vi.stubEnv('AUTH_TRUSTED_ORIGINS', 'https://app.example.test, https://api.example.test');

  const { env } = await import('../src/config/env.js');
  expect(env.AUTH_TRUSTED_ORIGINS).toEqual(['https://app.example.test', 'https://api.example.test']);
  expect(env.SMTP_SECURE).toBe(false);
  expect(env.SMTP_PORT).toBe(587);
  expect(env.MONITOR_EXECUTION_ENABLED).toBe(false);
  expect(env.MONITOR_SCHEDULER_ENABLED).toBe(false);
});

it.each([['true', true], ['false', false], [undefined, false]])('validates the monitor execution gate %s', async (value, enabled) => {
  vi.stubEnv('DATABASE_URL', 'postgresql://localhost/wolfsense');
  vi.stubEnv('MONITOR_EXECUTION_ENABLED', value);
  const { env } = await import('../src/config/env.js');
  expect(env.MONITOR_EXECUTION_ENABLED).toBe(enabled);
});

it('rejects ambiguous monitor execution settings', async () => {
  vi.stubEnv('DATABASE_URL', 'postgresql://localhost/wolfsense');
  vi.stubEnv('MONITOR_EXECUTION_ENABLED', 'TRUE');
  await expect(import('../src/config/env.js')).rejects.toThrow('Check MONITOR_EXECUTION_ENABLED.');
});

it.each([false, true])('requires explicit production egress confirmation when checks are enabled (%s)', async (confirmed) => {
  configureMail();
  vi.stubEnv('NODE_ENV', 'production');
  vi.stubEnv('DATABASE_URL', 'postgresql://localhost/wolfsense');
  vi.stubEnv('AUTH_TRUSTED_ORIGINS', 'https://app.example.test');
  vi.stubEnv('MONITOR_EXECUTION_ENABLED', 'true');
  vi.stubEnv('MONITOR_PRODUCTION_EGRESS_CONFIRMED', String(confirmed));
  if (confirmed) expect((await import('../src/config/env.js')).env.MONITOR_EXECUTION_ENABLED).toBe(true);
  else await expect(import('../src/config/env.js')).rejects.toThrow('Check MONITOR_PRODUCTION_EGRESS_CONFIRMED.');
});

it.each([['true', true], ['false', false], [undefined, false]])('validates the scheduler gate %s', async (value, enabled) => {
  vi.stubEnv('DATABASE_URL', 'postgresql://localhost/wolfsense');
  vi.stubEnv('MONITOR_SCHEDULER_ENABLED', value);
  const { env } = await import('../src/config/env.js');
  expect(env.MONITOR_SCHEDULER_ENABLED).toBe(enabled);
  expect(env.MONITOR_EXECUTION_ENABLED).toBe(false);
});

it('rejects an ambiguous scheduler setting', async () => {
  vi.stubEnv('DATABASE_URL', 'postgresql://localhost/wolfsense');
  vi.stubEnv('MONITOR_SCHEDULER_ENABLED', 'yes');
  await expect(import('../src/config/env.js')).rejects.toThrow('Check MONITOR_SCHEDULER_ENABLED.');
});

it('requires all mail settings in production', async () => {
  vi.stubEnv('NODE_ENV', 'production');
  vi.stubEnv('DATABASE_URL', 'postgresql://localhost/wolfsense');
  vi.stubEnv('AUTH_TRUSTED_ORIGINS', 'https://app.example.test');
  await expect(import('../src/config/env.js')).rejects.toThrow(
    'Check SMTP_HOST, SMTP_PORT, SMTP_SECURE, SMTP_USER, SMTP_PASS, SMTP_FROM, OTP_HMAC_SECRET.',
  );
});

it.each([
  ['SMTP_HOST', 'https://private.example.test'],
  ['SMTP_PORT', '65536'],
  ['SMTP_SECURE', 'yes'],
  ['SMTP_FROM', 'invalid-private-sender'],
  ['SMTP_PASS', undefined],
  ['OTP_HMAC_SECRET', 'private-invalid-secret'],
  ['OTP_HMAC_SECRET', testSecret.toUpperCase()],
])('rejects invalid or missing %s in a mail configuration without exposing values', async (key, value) => {
  vi.stubEnv('DATABASE_URL', 'postgresql://localhost/wolfsense');
  configureMail({ [key]: value });
  await expect(import('../src/config/env.js')).rejects.toThrow(
    `Invalid server configuration. Check ${key}.`,
  );
});

it('supports validated implicit TLS port settings', async () => {
  vi.stubEnv('DATABASE_URL', 'postgresql://localhost/wolfsense');
  configureMail({ SMTP_PORT: '465', SMTP_SECURE: 'true' });
  const { env } = await import('../src/config/env.js');
  expect(env).toMatchObject({ SMTP_PORT: 465, SMTP_SECURE: true });
});

it.each(['MAX_MONITORS_PER_USER', 'MAX_ACTIVE_MONITORS_GLOBAL'])('requires positive integer %s', async (key) => {
  vi.stubEnv('DATABASE_URL', 'postgresql://localhost/wolfsense');
  for (const value of ['0', '-1', '1.5', '', '1e2', '9007199254740992']) {
    vi.resetModules();
    vi.stubEnv(key, value);
    await expect(import('../src/config/env.js')).rejects.toThrow(key);
  }
  vi.resetModules();
  vi.stubEnv(key, '37');
  expect((await import('../src/config/env.js')).env[key]).toBe(37);
});
