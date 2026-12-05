import { randomUUID } from 'node:crypto';
import { emailVerificationPolicy as policy } from '../config/auth.js';
import { env } from '../config/env.js';
import { withTransaction } from '../db/transaction.js';
import {
  consumeVerificationChallenge,
  countRecentFailedAttempts,
  findOutstandingChallenge,
  findRecentSends,
  insertVerificationChallenge,
  invalidateFailedSend,
  invalidateOutstandingChallenge,
  lockVerificationUser,
  readVerificationTime,
  recordIncorrectAttempt,
} from '../repositories/email-verification.repository.js';
import { markEmailVerified } from '../repositories/user.repository.js';
import { ApiError } from '../utils/ApiError.js';
import { createOtp, hashOtp, otpHashesMatch } from '../utils/otp.js';
import { isMailConfigured, sendVerificationEmail } from './mail.service.js';

const invalidOtp = () => new ApiError(400, 'Verification code is invalid or expired.', 'OTP_INVALID');

function rateLimitError(message, code, remainingMs) {
  const error = new ApiError(429, message, code);
  error.retryAfter = Math.max(1, Math.ceil(remainingMs / 1_000));
  return error;
}

async function requireVerificationAccount(client, userId) {
  const user = await lockVerificationUser(client, userId);
  if (!user) throw new ApiError(401, 'Session is invalid or expired.', 'SESSION_INVALID');
  return user;
}

function digest(otp, userId, challengeId) {
  return hashOtp({ otp, userId, challengeId, purpose: policy.purpose });
}

function createReplacementOtp(userId, recentSends) {
  // Avoid repeating a recently issued code, even when the previous send failed.
  for (let attempt = 0; attempt < 10; attempt += 1) {
    const otp = createOtp();
    const reused = recentSends.some(({ id, otpHash }) => otpHashesMatch(otpHash, digest(otp, userId, id)));
    if (!reused) return otp;
  }
  throw new Error('Could not generate a fresh verification code.');
}

export async function requestEmailVerification(userId) {
  const mailConfigured = isMailConfigured();
  const challenge = await withTransaction(async (client) => {
    const user = await requireVerificationAccount(client, userId);
    if (user.isEmailVerified) return null;
    if (!mailConfigured) {
      throw new ApiError(503, 'Email delivery is unavailable.', 'EMAIL_SERVICE_UNAVAILABLE');
    }

    const now = await readVerificationTime(client);
    const windowMs = policy.sendWindowSeconds * 1_000;
    const recent = await findRecentSends(client, userId, new Date(now - windowMs), policy.maxSends);
    const cooldown = recent.length ? recent[0].createdAt.getTime() + policy.resendCooldownSeconds * 1_000 - now : 0;
    if (recent.length === policy.maxSends) {
      const quota = recent.at(-1).createdAt.getTime() + windowMs - now;
      throw rateLimitError('Too many verification emails requested.', 'OTP_SEND_LIMIT', Math.max(quota, cooldown));
    }
    if (cooldown > 0) {
      throw rateLimitError('Wait before requesting another code.', 'OTP_RESEND_COOLDOWN', cooldown);
    }

    const id = randomUUID();
    const otp = createReplacementOtp(userId, recent);
    await invalidateOutstandingChallenge(client, userId, now);
    await insertVerificationChallenge(client, {
      id, userId, email: user.email, otpHash: digest(otp, userId, id), now,
      expiresAt: new Date(now.getTime() + policy.lifetimeSeconds * 1_000),
    });
    return { id, email: user.email, otp };
  });

  if (!challenge) return { alreadyVerified: true };

  const accepted = await sendVerificationEmail({
    to: challenge.email, otp: challenge.otp, expiresIn: policy.lifetimeSeconds,
  });
  if (!accepted) {
    await invalidateFailedSend(userId, challenge.id);
    throw new ApiError(503, 'Email delivery failed. Try again after the resend cooldown.', 'EMAIL_DELIVERY_FAILED');
  }
  return { expiresIn: policy.lifetimeSeconds, resendAfter: policy.resendCooldownSeconds };
}

export async function verifyEmailCode(userId, otp) {
  const result = await withTransaction(async (client) => {
    const user = await requireVerificationAccount(client, userId);
    if (user.isEmailVerified) return { user, alreadyVerified: true };
    if (!env.OTP_HMAC_SECRET) {
      throw new ApiError(503, 'Email verification is unavailable.', 'EMAIL_SERVICE_UNAVAILABLE');
    }

    const challenge = await findOutstandingChallenge(client, userId);
    const now = await readVerificationTime(client);
    const windowMs = policy.accountAttemptWindowSeconds * 1_000;
    const failures = await countRecentFailedAttempts(client, userId, new Date(now - windowMs));
    if (failures.attempts >= policy.maxAccountAttempts) {
      throw rateLimitError('Too many incorrect verification attempts.', 'OTP_VERIFICATION_LIMIT',
        failures.oldestLastFailure.getTime() + windowMs - now);
    }
    if (!challenge || challenge.email !== user.email || challenge.expiresAt <= now) throw invalidOtp();
    if (challenge.attempts >= policy.maxChallengeAttempts) {
      throw new ApiError(429, 'Request a new verification code.', 'OTP_ATTEMPTS_EXHAUSTED');
    }

    if (!otpHashesMatch(challenge.otpHash, digest(otp, userId, challenge.id))) {
      const exhausted = challenge.attempts + 1 === policy.maxChallengeAttempts;
      if (!await recordIncorrectAttempt(client, challenge.id, exhausted)) throw invalidOtp();
      // Return the rejection so the attempt and any invalidation commit first.
      return { error: exhausted
        ? new ApiError(429, 'Request a new verification code.', 'OTP_ATTEMPTS_EXHAUSTED')
        : invalidOtp() };
    }

    const consumedAt = await consumeVerificationChallenge(client, challenge.id);
    if (!consumedAt) throw invalidOtp();
    return { user: await markEmailVerified(client, userId, consumedAt) };
  });

  if (result.error) throw result.error;
  return result;
}
