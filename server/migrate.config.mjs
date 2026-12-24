import { baseEnvSchema, readEnv } from './src/config/environment.js';

const { DATABASE_URL } = readEnv(baseEnvSchema);

export default {
  'database-url-var': {
    connectionString: DATABASE_URL,
    connectionTimeoutMillis: 5_000,
  },
  'migrations-dir': 'migrations',
  schema: 'public',
  'migrations-schema': process.env.WOLF_PRIVATE_LEDGER === 'true' ? 'wolf_ledger' : 'public',
  'migrations-table': 'pgmigrations',
  'check-order': true,
  verbose: false,
};
