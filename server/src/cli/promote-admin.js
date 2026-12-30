import pg from 'pg';
import { baseEnvSchema, readEnv } from '../config/environment.js';

async function promote(email) {
  const { DATABASE_URL } = readEnv(baseEnvSchema);
  const client = new pg.Client({ connectionString: DATABASE_URL, connectionTimeoutMillis: 5000 });
  try {
    await client.connect();
    const { rowCount } = await client.query(
      `UPDATE public.users SET role = 'ADMIN', updated_at = clock_timestamp()
       WHERE email = $1 AND email_verified_at IS NOT NULL AND role = 'USER' AND NOT is_suspended`,
      [email],
    );
    if (rowCount) return console.log('Account promoted.');
    const { rows: [user] } = await client.query(
      'SELECT role FROM public.users WHERE email = $1 AND email_verified_at IS NOT NULL', [email],
    );
    if (user?.role === 'ADMIN') return console.log('Account is already an administrator.');
    console.error('No eligible verified account found. Check suspension status.');
    process.exitCode = 1;
  } finally {
    await client.end();
  }
}

if (process.argv.length !== 3 || !process.argv[2].trim()) {
  console.error('Usage: npm run admin:promote -- <email>');
  process.exitCode = 1;
} else {
  try {
    await promote(process.argv[2].trim().toLowerCase());
  } catch {
    console.error('Promotion failed. Check database configuration, migrations and permissions.');
    process.exitCode = 1;
  }
}
