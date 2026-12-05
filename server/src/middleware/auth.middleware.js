import { findActiveSession } from '../repositories/auth-session.repository.js';
import { ApiError } from '../utils/ApiError.js';
import { accessCookie } from '../utils/authCookies.js';
import { verifyAccessToken } from '../utils/token.js';

export async function requireAuth(request, _response, next) {
  const token = request.cookies[accessCookie.name];
  if (!token) throw new ApiError(401, 'Authentication is required.', 'AUTH_REQUIRED');

  const identity = verifyAccessToken(token);
  const user = await findActiveSession(identity.sessionId, identity.userId);
  if (!user) throw new ApiError(401, 'Session is invalid or expired.', 'SESSION_INVALID');

  request.auth = { ...identity, user };
  next();
}
