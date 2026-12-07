import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { passwordResetPolicy as policy } from '../config/auth.js';
import { env } from '../config/env.js';
import { readDatabaseTime, withTransaction } from '../db/transaction.js';
import { revokeUserSessions } from '../repositories/auth-session.repository.js';
import { invalidateOutstandingChallenge } from '../repositories/email-verification.repository.js';
import {
  consumeResetCredential,
  countRecentResetFailures,
  findRecentResetSends,
  findRecoveryUser,
  findResetCredential,
  insertResetChallenge,
  invalidateFailedResetSend,
  invalidateOutstandingResets,
  lockPendingResetOtp,
  lockRecoveryUser,
  lockResetCredential,
  recordIncorrectResetOtp,
  storeResetCredential,
} from '../repositories/password-reset.repository.js';
import { updatePasswordHash } from '../repositories/user.repository.js';
import { ApiError } from '../utils/ApiError.js';
import { createFreshOtp, hashOtp, otpHashesMatch } from '../utils/otp.js';
import { hashPassword } from '../utils/password.js';
import { createResetToken, hashResetToken } from '../utils/token.js';
import { isMailConfigured, sendPasswordChangedEmail, sendPasswordResetEmail } from './mail.service.js';

const resetUnavailable = () => new ApiError(503, 'Password recovery is unavailable.', 'PASSWORD_RECOVERY_UNAVAILABLE');
const invalidCode = () => new ApiError(400, 'Reset code is invalid or expired.', 'INVALID_RESET_OTP');
const invalidCredential = () => new ApiError(401, 'Reset credential is invalid or expired.', 'INVALID_RESET_CREDENTIAL');
const recoveryDeliveries = new Set();

function digest(otp, userId, challengeId) {
  return hashOtp({ otp, userId, challengeId, purpose: policy.purpose });
}

async function issueResetChallenge(email) {
  const account = await findRecoveryUser(email);
  if (!account) return null;

  return withTransaction(async (client) => {
    const user = await lockRecoveryUser(client, account.id);
    if (!user || user.email !== email) return null;

    const now = await readDatabaseTime(client);
    const cutoff = new Date(now.getTime() - policy.sendWindowSeconds * 1_000);
    const recent = await findRecentResetSends(client, user.id, cutoff, policy.maxSends);
    const latest = recent[0];
    if (recent.length >= policy.maxSends ||
        (latest && now - latest.createdAt < policy.resendCooldownSeconds * 1_000)) return null;

    const id = randomUUID();
    const otp = createFreshOtp({ userId: user.id, purpose: policy.purpose, length: policy.otpLength, recentSends: recent });
    await invalidateOutstandingResets(client, user.id);
    await insertResetChallenge(client, {
      id, userId: user.id, email: user.email, otpHash: digest(otp, user.id, id), now,
      expiresAt: new Date(now.getTime() + policy.lifetimeSeconds * 1_000),
    });
    return { id, userId: user.id, email: user.email, otp };
  });
}

async function deliverPasswordReset(email) {
  const challenge = await issueResetChallenge(email);
  if (!challenge) return;
  const accepted = await sendPasswordResetEmail({
    to: challenge.email, otp: challenge.otp, expiresIn: policy.lifetimeSeconds,
  });
  if (accepted) return;
  try {
    await invalidateFailedResetSend(challenge.userId, challenge.id);
  } catch {
    return 'password_reset_delivery_cleanup_failed';
  }
  return 'password_reset_otp_delivery_failed';
}

export async function requestPasswordReset(email, reportFailure) {
  if (!isMailConfigured() || !env.OTP_HMAC_SECRET ||
      recoveryDeliveries.size >= policy.maxConcurrentDeliveries) throw resetUnavailable();

  const delivery = deliverPasswordReset(email).catch(() => 'password_reset_processing_failed')
    .then((event) => { if (event) reportFailure(event); })
    .finally(() => recoveryDeliveries.delete(delivery));
  recoveryDeliveries.add(delivery);
  // Recovery lookup, challenge persistence and SMTP run independently of the response.
  await delay(policy.minimumForgotResponseMs);
}

export async function drainPasswordResetDeliveries() {
  await Promise.allSettled(recoveryDeliveries);
}

export async function exchangePasswordResetOtp({ email, otp }) {
  if (!env.OTP_HMAC_SECRET) throw resetUnavailable();
  const account = await findRecoveryUser(email);
  if (!account) throw invalidCode();

  const credential = await withTransaction(async (client) => {
    const user = await lockRecoveryUser(client, account.id);
    if (!user || user.email !== email) return null;

    const challenge = await lockPendingResetOtp(client, user.id, user.email);
    const now = await readDatabaseTime(client);
    if (!challenge || challenge.expiresAt <= now || challenge.attempts >= policy.maxChallengeAttempts) return null;

    const cutoff = new Date(now.getTime() - policy.accountAttemptWindowSeconds * 1_000);
    if (await countRecentResetFailures(client, user.id, cutoff) >= policy.maxAccountAttempts) return null;

    if (!otpHashesMatch(challenge.otpHash, digest(otp, user.id, challenge.id))) {
      await recordIncorrectResetOtp(client, challenge.id, challenge.attempts + 1 === policy.maxChallengeAttempts);
      // Commit the incorrect attempt before reporting the generic rejection.
      return null;
    }

    const { token, hash } = createResetToken();
    const expiresAt = new Date(now.getTime() + policy.resetTokenSeconds * 1_000);
    if (!await storeResetCredential(client, challenge.id, hash, now, expiresAt)) return null;
    return { token, expiresAt };
  });

  if (!credential) throw invalidCode();
  return credential;
}

export async function resetPassword({ token, newPassword }) {
  const hash = hashResetToken(token);
  if (!hash) throw invalidCredential();

  const credential = await findResetCredential(hash);
  if (!credential) throw invalidCredential();
  const passwordHash = await hashPassword(newPassword);

  const email = await withTransaction(async (client) => {
    const user = await lockRecoveryUser(client, credential.userId);
    if (!user || !await lockResetCredential(client, hash, credential.id, user.id, user.email)) {
      throw invalidCredential();
    }

    await updatePasswordHash(client, user.id, passwordHash);
    const consumedAt = await consumeResetCredential(client, credential.id);
    if (!consumedAt) throw invalidCredential();
    await invalidateOutstandingResets(client, user.id);
    await invalidateOutstandingChallenge(client, user.id, consumedAt);
    await revokeUserSessions(client, user.id);
    return user.email;
  });

  return { notificationFailed: !await sendPasswordChangedEmail(email) };
}
