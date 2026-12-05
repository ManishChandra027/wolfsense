import { createHmac, randomInt, timingSafeEqual } from 'node:crypto';
import { emailVerificationPolicy } from '../config/auth.js';
import { env } from '../config/env.js';

export function createOtp(length = emailVerificationPolicy.otpLength) {
  return String(randomInt(10 ** length)).padStart(length, '0');
}

export function createFreshOtp({ userId, purpose, length, recentSends }) {
  // Avoid repeating a recently issued code, even when its send failed.
  for (let attempt = 0; attempt < 10; attempt += 1) {
    const otp = createOtp(length);
    const reused = recentSends.some(({ id, otpHash }) => (
      otpHashesMatch(otpHash, hashOtp({ otp, userId, challengeId: id, purpose }))
    ));
    if (!reused) return otp;
  }
  throw new Error('Could not generate a fresh verification code.');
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
