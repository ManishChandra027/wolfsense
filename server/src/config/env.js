import { z } from 'zod';
import { baseEnvSchema, readEnv } from './environment.js';

const secretSchema = z.string().regex(/^[a-fA-F0-9]{64}$/);
const monitoringFlag = z.enum(['true', 'false']).default('false').transform((value) => value === 'true');
const smtpKeys = ['SMTP_HOST', 'SMTP_PORT', 'SMTP_SECURE', 'SMTP_USER', 'SMTP_PASS', 'SMTP_FROM'];

function isHttpOrigin(value) {
  try {
    const url = new URL(value);
    return (url.protocol === 'https:' || url.protocol === 'http:') && url.origin === value;
  } catch {
    return false;
  }
}

const positiveLimit = z.string().regex(/^[1-9]\d*$/).transform(Number).pipe(z.int().positive());

const envSchema = baseEnvSchema.extend({
  ACCESS_TOKEN_SECRET: secretSchema,
  MAX_MONITORS_PER_USER: positiveLimit.default(2),
  MAX_ACTIVE_MONITORS_GLOBAL: positiveLimit.default(20),
  TRUST_COMPOSE_FRONTEND: z.enum(['true', 'false']).optional(),
  INCIDENT_EMAIL_ALERTS_ENABLED: monitoringFlag,
  MONITOR_EXECUTION_ENABLED: monitoringFlag,
  MONITOR_SCHEDULER_ENABLED: monitoringFlag,
  MONITOR_PRODUCTION_EGRESS_CONFIRMED: monitoringFlag,
  AUTH_TRUSTED_ORIGINS: z.string()
    .transform((value) => value.split(',').map((origin) => origin.trim()))
    .pipe(z.array(z.string().refine(isHttpOrigin)).min(1))
    .optional(),
  SMTP_HOST: z.union([z.hostname(), z.ipv4(), z.ipv6()]).optional(),
  SMTP_PORT: z.string().regex(/^\d{1,5}$/).transform(Number)
    .pipe(z.number().int().min(1).max(65_535)).optional(),
  SMTP_SECURE: z.enum(['true', 'false']).transform((value) => value === 'true').optional(),
  SMTP_USER: z.string().min(1).optional(),
  SMTP_PASS: z.string().min(1).optional(),
  SMTP_FROM: z.email().max(254).optional(),
  OTP_HMAC_SECRET: secretSchema.optional(),
}).superRefine((config, context) => {
  if (config.NODE_ENV === 'production' && config.MONITOR_EXECUTION_ENABLED && !config.MONITOR_PRODUCTION_EGRESS_CONFIRMED) {
    context.addIssue({ code: 'custom', path: ['MONITOR_PRODUCTION_EGRESS_CONFIRMED'] });
  }
  if (config.NODE_ENV === 'production' &&
      (!config.AUTH_TRUSTED_ORIGINS || config.AUTH_TRUSTED_ORIGINS.some((origin) => !origin.startsWith('https://')))) {
    context.addIssue({ code: 'custom', path: ['AUTH_TRUSTED_ORIGINS'] });
  }

  if (config.NODE_ENV === 'production' || smtpKeys.some((key) => config[key] !== undefined)) {
    for (const key of [...smtpKeys, 'OTP_HMAC_SECRET']) {
      if (config[key] === undefined) context.addIssue({ code: 'custom', path: [key] });
    }
  }

  if (config.OTP_HMAC_SECRET?.toLowerCase() === config.ACCESS_TOKEN_SECRET.toLowerCase()) {
    context.addIssue({ code: 'custom', path: ['OTP_HMAC_SECRET'] });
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
