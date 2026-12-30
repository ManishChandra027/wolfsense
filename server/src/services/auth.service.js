import { randomUUID } from 'node:crypto';
import { authPolicy } from '../config/auth.js';
import { withTransaction } from '../db/transaction.js';
import {
  insertAuthSession,
  lockSessionByRefreshHash,
  revokeAuthSession,
  rotateRefreshHash,
} from '../repositories/auth-session.repository.js';
import { findUserForLogin, insertUser, lockUserForLogin } from '../repositories/user.repository.js';
import { ApiError } from '../utils/ApiError.js';
import { hashPassword, verifyPassword } from '../utils/password.js';
import { createRefreshToken, hashRefreshToken, signAccessToken, verifyAccessToken } from '../utils/token.js';

// Synthetic hash with the registration work factors. It belongs to no account.
const dummyHash = '$argon2id$v=19$m=19456,t=2,p=1$Z+cVlPUZW535ayAEfAyknA$A0+in5rTnC9fvr2S2P33YQQFdb/hP97k5Cg2ZBauQis';

function invalidSession() {
  return new ApiError(401, 'Session is invalid or expired.', 'SESSION_INVALID');
}

export async function registerUser({ fullName, email, password }) {
  const passwordHash = await hashPassword(password);

  try {
    const user = await insertUser({ fullName, email, passwordHash });
    if (!user) throw new ApiError(403, 'Registration is temporarily disabled. Please try again later.', 'REGISTRATION_DISABLED');
    return user;
  } catch (error) {
    if (error?.code === '23505' && error.constraint === 'users_email_key') {
      throw new ApiError(409, 'An account with this email already exists', 'EMAIL_ALREADY_REGISTERED');
    }

    throw error;
  }
}

export async function loginUser({ email, password }) {
  const account = await findUserForLogin(email);
  const validPassword = await verifyPassword(account?.passwordHash ?? dummyHash, password);
  const invalidCredentials = new ApiError(401, 'Invalid email or password.', 'INVALID_CREDENTIALS');
  if (!account || !validPassword) {
    throw invalidCredentials;
  }

  return withTransaction(async (client) => {
    const current = await lockUserForLogin(client, account.id);
    if (!current || current.email !== email || current.passwordHash !== account.passwordHash) {
      throw invalidCredentials;
    }

    const sessionId = randomUUID();
    const expiresAt = new Date(Date.now() + authPolicy.refreshSessionMs);
    const refresh = createRefreshToken();
    const accessToken = signAccessToken(current.id, sessionId);
    await insertAuthSession(client, { id: sessionId, userId: current.id, refreshTokenHash: refresh.hash, expiresAt });

    return {
      user: {
        id: current.id,
        fullName: current.fullName,
        email: current.email,
        role: current.role,
        isSuspended: current.isSuspended,
        monitoringEnabled: current.monitoringEnabled,
        isEmailVerified: current.emailVerifiedAt !== null,
      },
      accessToken,
      refreshToken: refresh.token,
    };
  });
}

export async function refreshSession(token) {
  if (!token) throw new ApiError(401, 'Refresh token is required.', 'REFRESH_REQUIRED');
  const hash = hashRefreshToken(token);
  const invalidRefresh = new ApiError(401, 'Refresh token is invalid.', 'INVALID_REFRESH_TOKEN');
  if (!hash) throw invalidRefresh;

  return withTransaction(async (client) => {
    const session = await lockSessionByRefreshHash(client, hash);
    if (!session) throw invalidRefresh;

    const { sessionId, user, expiresAt, revokedAt, isCurrent } = session;
    if (!isCurrent) {
      await revokeAuthSession(sessionId, user.id, client);
      // Return to commit the revocation before the controller rejects the request.
      return { replay: true };
    }

    const now = Date.now();
    const issuedAt = Math.floor(now / 1_000);
    const expiresIn = Math.min(authPolicy.accessTokenSeconds, Math.floor(expiresAt.getTime() / 1_000) - issuedAt);
    if (revokedAt || expiresIn <= 0) throw invalidSession();

    const refresh = createRefreshToken();
    const accessToken = signAccessToken(user.id, sessionId, { issuedAt, expiresIn });
    const rotated = await rotateRefreshHash(client, sessionId, hash, refresh.hash);
    if (!rotated) throw invalidSession();

    return {
      user, accessToken, refreshToken: refresh.token,
      accessExpiresAt: (issuedAt + expiresIn) * 1_000,
      refreshExpiresAt: expiresAt.getTime(),
    };
  });
}

export async function logoutSession(refreshToken, accessToken) {
  const hash = hashRefreshToken(refreshToken);
  if (hash) {
    const foundSession = await withTransaction(async (client) => {
      const session = await lockSessionByRefreshHash(client, hash);
      if (!session) return false;

      // A refresh may have consumed this digest while logout was waiting.
      await revokeAuthSession(session.sessionId, session.user.id, client);
      return true;
    });
    if (foundSession) return;
  }

  if (!accessToken) return;
  let identity;
  try {
    identity = verifyAccessToken(accessToken);
  } catch (error) {
    if (error instanceof ApiError && error.statusCode === 401) return;
    throw error;
  }
  await revokeAuthSession(identity.sessionId, identity.userId);
}
