import { Pool } from 'pg';
import { env } from '../config/env.js';
import { logger } from '../config/logger.js';

const queryTimeoutMs = 5_000;
const poolConfig = {
  connectionString: env.DATABASE_URL,
  max: 10,
  connectionTimeoutMillis: 5_000,
  idleTimeoutMillis: 30_000,
  query_timeout: queryTimeoutMs,
  statement_timeout: 4_000,
};

let pool;

export function getPool() {
  if (!pool) {
    pool = new Pool(poolConfig);
    pool.on('error', () => {
      logger.error({ event: 'database_idle_client_error' }, 'PostgreSQL lost an idle connection');
    });
  }

  return pool;
}

export async function verifyDatabaseConnection() {
  await getPool().query({ text: 'SELECT 1;', query_timeout: queryTimeoutMs });
}

export async function closeDatabasePool() {
  await pool?.end();
}
