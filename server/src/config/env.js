import { z } from 'zod';
import { baseEnvSchema, readEnv } from './environment.js';

function isHttpOrigin(value) {
  try {
    const url = new URL(value);
    return (url.protocol === 'https:' || url.protocol === 'http:') && url.origin === value;
  } catch {
    return false;
  }
}

const envSchema = baseEnvSchema.extend({
  ACCESS_TOKEN_SECRET: z.string().regex(/^[a-fA-F0-9]{64}$/),
  AUTH_TRUSTED_ORIGINS: z.string()
    .transform((value) => value.split(',').map((origin) => origin.trim()))
    .pipe(z.array(z.string().refine(isHttpOrigin)).min(1))
    .optional(),
}).superRefine((config, context) => {
  if (config.NODE_ENV === 'production' &&
      (!config.AUTH_TRUSTED_ORIGINS || config.AUTH_TRUSTED_ORIGINS.some((origin) => !origin.startsWith('https://')))) {
    context.addIssue({ code: 'custom', path: ['AUTH_TRUSTED_ORIGINS'] });
  }
});

const config = readEnv(envSchema);
const localOrigins = [config.PORT, 5173].flatMap((port) => [
  `http://localhost:${port}`,
  `http://127.0.0.1:${port}`,
]);

export const env = {
  ...config,
  AUTH_TRUSTED_ORIGINS: config.AUTH_TRUSTED_ORIGINS ?? localOrigins,
};
