import { createHash, randomBytes } from 'node:crypto';
import jwt from 'jsonwebtoken';
import { authPolicy, passwordResetPolicy } from '../config/auth.js';
import { env } from '../config/env.js';
import { ApiError } from './ApiError.js';

const uuid = /^[a-f\d]{8}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{12}$/i;

export function signAccessToken(userId, sessionId, {
  issuedAt = Math.floor(Date.now() / 1_000),
  expiresIn = authPolicy.accessTokenSeconds,
} = {}) {
  return jwt.sign({ sid: sessionId, iat: issuedAt }, Buffer.from(env.ACCESS_TOKEN_SECRET, 'hex'), {
    subject: userId,
    algorithm: authPolicy.jwtAlgorithm,
    issuer: authPolicy.jwtIssuer,
    audience: authPolicy.jwtAudience,
    expiresIn,
  });
}

export function verifyAccessToken(token) {
  const now = Math.floor(Date.now() / 1_000);
  const invalidToken = new ApiError(401, 'Access token is invalid.', 'INVALID_ACCESS_TOKEN');
  if (typeof token !== 'string' || token.length > 2_048) throw invalidToken;

  let claims;
  try {
    claims = jwt.verify(token, Buffer.from(env.ACCESS_TOKEN_SECRET, 'hex'), {
      algorithms: [authPolicy.jwtAlgorithm],
      issuer: authPolicy.jwtIssuer,
      audience: authPolicy.jwtAudience,
      clockTimestamp: now,
      // Check expiry after claim validation so only well-formed, verified tokens count as expired.
      ignoreExpiration: true,
    });
  } catch (error) {
    if (error instanceof jwt.JsonWebTokenError) throw invalidToken;
    throw error;
  }

  if (typeof claims !== 'object' || claims === null || Object.keys(claims).length !== 6 ||
      typeof claims.sub !== 'string' || !uuid.test(claims.sub) ||
      typeof claims.sid !== 'string' || !uuid.test(claims.sid) ||
      claims.aud !== authPolicy.jwtAudience || !Number.isSafeInteger(claims.iat) ||
      !Number.isSafeInteger(claims.exp) || claims.iat < 0 || claims.iat > now ||
      claims.exp <= claims.iat || claims.exp - claims.iat > authPolicy.accessTokenSeconds) {
    throw invalidToken;
  }

  if (claims.exp <= now) {
    throw new ApiError(401, 'Access token has expired.', 'ACCESS_TOKEN_EXPIRED');
  }

  return { userId: claims.sub, sessionId: claims.sid, expiresAt: claims.exp * 1000 };
}

function hashOpaqueToken(token, bytes) {
  if (typeof token !== 'string' || token.length !== Math.ceil(bytes * 4 / 3) ||
      !/^[A-Za-z0-9_-]+$/.test(token)) return null;
  // Reject alternate encodings with nonzero padding bits.
  if (Buffer.from(token, 'base64url').toString('base64url') !== token) return null;

  return createHash('sha256').update(token).digest('hex');
}

function createOpaqueToken(bytes) {
  const token = randomBytes(bytes).toString('base64url');
  return { token, hash: hashOpaqueToken(token, bytes) };
}

export function hashRefreshToken(token) {
  return hashOpaqueToken(token, 32);
}

export function createRefreshToken() {
  return createOpaqueToken(32);
}

export function hashResetToken(token) {
  return hashOpaqueToken(token, passwordResetPolicy.resetTokenBytes);
}

export function createResetToken() {
  return createOpaqueToken(passwordResetPolicy.resetTokenBytes);
}
