import { readDatabaseTime, withTransaction } from '../db/transaction.js';
import { lockActiveSession, revokeUserSessions } from '../repositories/auth-session.repository.js';
import { invalidateOutstandingChallenge } from '../repositories/email-verification.repository.js';
import { invalidateOutstandingResets } from '../repositories/password-reset.repository.js';
import { findPasswordHashById, lockUserForLogin, updateFullName, updatePasswordHash } from '../repositories/user.repository.js';
import { ApiError } from '../utils/ApiError.js';
import { hashPassword, verifyPassword } from '../utils/password.js';

const invalidSession = () => new ApiError(401, 'Session is invalid or expired.', 'SESSION_INVALID');

export function updateProfile({ userId, sessionId }, fullName) {
  return withTransaction(async (client) => {
    // Recheck authorization after waiting for the same user lock as password changes.
    const user = await lockUserForLogin(client, userId);
    if (!user || !await lockActiveSession(client, sessionId, userId)) throw invalidSession();
    if (user.emailVerifiedAt === null) throw new ApiError(403, 'Verify your email to continue.', 'EMAIL_NOT_VERIFIED');
    return updateFullName(client, userId, fullName);
  });
}

export async function changePassword({ userId, sessionId }, { currentPassword, newPassword }) {
  const previousHash = await findPasswordHashById(userId);
  if (!previousHash) throw invalidSession();
  if (!await verifyPassword(previousHash, currentPassword)) {
    throw new ApiError(400, 'Current password is incorrect.', 'INVALID_CURRENT_PASSWORD');
  }
  const passwordHash = await hashPassword(newPassword);

  return withTransaction(async (client) => {
    // Login, recovery and password changes serialize on the user row.
    const user = await lockUserForLogin(client, userId);
    if (!user || !await lockActiveSession(client, sessionId, userId)) throw invalidSession();
    if (user.emailVerifiedAt === null) throw new ApiError(403, 'Verify your email to continue.', 'EMAIL_NOT_VERIFIED');
    if (user.passwordHash !== previousHash) {
      throw new ApiError(409, 'Your password changed while this request was running.', 'PASSWORD_CHANGED');
    }
    const now = await readDatabaseTime(client);
    await updatePasswordHash(client, userId, passwordHash);
    await invalidateOutstandingResets(client, userId);
    await invalidateOutstandingChallenge(client, userId, now);
    await revokeUserSessions(client, userId);
    return user.email;
  });
}
