import { createHmac, randomInt, timingSafeEqual } from 'node:crypto';
import { emailVerificationPolicy } from '../config/auth.js';
import { env } from '../config/env.js';

export function createOtp() {
  const length = emailVerificationPolicy.otpLength;
  return String(randomInt(10 ** length)).padStart(length, '0');
}

export function hashOtp({ otp, userId, challengeId, purpose }) {
  return createHmac('sha256', Buffer.from(env.OTP_HMAC_SECRET, 'hex'))
    .update(JSON.stringify([purpose, userId, challengeId, otp]))
    .digest('hex');
}

export function otpHashesMatch(stored, submitted) {
  const sha256 = /^[a-f0-9]{64}$/;
  if (typeof stored !== 'string' || !sha256.test(stored) ||
      typeof submitted !== 'string' || !sha256.test(submitted)) return false;

  return timingSafeEqual(Buffer.from(stored, 'hex'), Buffer.from(submitted, 'hex'));
}
