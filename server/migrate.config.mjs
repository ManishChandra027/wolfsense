import { env } from './src/config/env.js';

export default {
  'database-url-var': {
    connectionString: env.DATABASE_URL,
    connectionTimeoutMillis: 5_000,
  },
  'migrations-dir': 'migrations',
  schema: 'public',
  'migrations-schema': 'public',
  'migrations-table': 'pgmigrations',
  'check-order': true,
  verbose: false,
};
