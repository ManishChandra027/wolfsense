import { expect, it, vi } from 'vitest';
import { Pool } from 'pg';
import { closeDatabasePool, getPool, verifyDatabaseConnection } from '../src/db/index.js';

vi.mock('../src/config/env.js', () => ({
  env: { DATABASE_URL: 'postgresql://test:test@localhost/wolfsense_test', LOG_LEVEL: 'silent' },
}));

vi.mock('pg', () => ({
  Pool: vi.fn(class {
    on = vi.fn();
    query = vi.fn().mockResolvedValue({ rows: [{ '?column?': 1 }] });
    end = vi.fn().mockResolvedValue(undefined);
  }),
}));

it('imports the application and closes an unused pool without opening a connection', async () => {
  await import('../src/app.js');
  await closeDatabasePool();
  expect(Pool).not.toHaveBeenCalled();
});

it('reuses one bounded pool for a connectivity query and closes it', async () => {
  await verifyDatabaseConnection();
  const pool = getPool();
  expect(getPool()).toBe(pool);
  expect(Pool).toHaveBeenCalledExactlyOnceWith({
    connectionString: 'postgresql://test:test@localhost/wolfsense_test',
    max: 10,
    connectionTimeoutMillis: 5000,
    idleTimeoutMillis: 30000,
    query_timeout: 5000,
    statement_timeout: 4000,
  });
  expect(pool.on).toHaveBeenCalledWith('error', expect.any(Function));
  expect(pool.query).toHaveBeenCalledExactlyOnceWith({
    text: 'SELECT 1;',
    query_timeout: 5000,
  });

  await closeDatabasePool();
  expect(pool.end).toHaveBeenCalledTimes(1);
});
