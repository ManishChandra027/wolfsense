import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import { z } from 'zod';

const envPath = fileURLToPath(new URL('../../.env', import.meta.url));
const { error } = dotenv.config({ path: envPath, quiet: true });

if (error && error.code !== 'ENOENT') {
  throw new Error('Unable to read the server .env file.');
}

export const baseEnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  LOG_LEVEL: z.enum(['trace', 'debug', 'info', 'warn', 'error', 'fatal', 'silent']).default('info'),
  PORT: z.string()
    .regex(/^\d+$/)
    .transform(Number)
    .pipe(z.number().int().min(1).max(65535))
    .default(5000),
  DATABASE_URL: z.string().refine((value) => {
    try {
      const url = new URL(value);
      // Check that encoded components can be decoded before pg uses them.
      decodeURIComponent(value);
      return /^postgres(?:ql)?:\/\//.test(value)
        && Boolean(url.hostname)
        && url.pathname.length > 1
        && url.port !== '0'
        && !url.hash;
    } catch {
      return false;
    }
  }),
});

export function readEnv(schema) {
  const result = schema.safeParse(process.env);

  if (!result.success) {
    const invalidKeys = [...new Set(result.error.issues.map(({ path }) => path.join('.')))];
    throw new Error(`Invalid server configuration. Check ${invalidKeys.join(', ')}.`);
  }

  return result.data;
}
