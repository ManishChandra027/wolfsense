import { createHash, randomBytes } from 'node:crypto';
import jwt from 'jsonwebtoken';
import { authPolicy } from '../config/auth.js';
import { env } from '../config/env.js';

export function signAccessToken(userId, sessionId) {
  return jwt.sign({ sid: sessionId }, Buffer.from(env.ACCESS_TOKEN_SECRET, 'hex'), {
    subject: userId,
    algorithm: authPolicy.jwtAlgorithm,
    issuer: authPolicy.jwtIssuer,
    audience: authPolicy.jwtAudience,
    expiresIn: authPolicy.accessTokenSeconds,
  });
}

export function createRefreshToken() {
  const token = randomBytes(32).toString('base64url');
  const hash = createHash('sha256').update(token).digest('hex');
  return { token, hash };
}
