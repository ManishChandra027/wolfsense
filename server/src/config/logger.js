import pino from 'pino';
import { env } from './env.js';

const sensitiveFields = [
  'password', 'currentPassword', 'newPassword', 'passwordHash', 'password_hash',
  'accessToken', 'access_token', 'refreshToken', 'refresh_token',
  'refreshTokenHash', 'refresh_token_hash', 'tokenHash', 'token_hash',
  'passwordResetToken', 'resetToken', 'resetTokenHash', 'reset_token_hash',
  'ACCESS_TOKEN_SECRET', 'accessTokenSecret',
  'otp', 'otpHash', 'otp_hash', 'OTP_HMAC_SECRET', 'otpHmacSecret',
  'SMTP_USER', 'SMTP_PASS', 'smtpUser', 'smtpPass', 'mailText', 'mailHtml',
  'apiKey', 'api_key', 'DATABASE_URL', 'databaseUrl', 'connectionString',
];

const sensitiveHeaders = ['authorization', 'cookie', 'set-cookie', 'x-api-key'];
const headerPaths = ['headers', '*.headers'].flatMap((name) =>
  sensitiveHeaders.map((header) => `${name}["${header}"]`),
);

export function createLogger(level, destination) {
  return pino({
    level,
    base: { name: 'WolfSense' },
    redact: [...headerPaths, ...sensitiveFields, ...sensitiveFields.map((field) => `*.${field}`)],
  }, destination);
}

export const logger = createLogger(env.LOG_LEVEL);
