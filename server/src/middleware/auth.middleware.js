import { findActiveSession } from '../repositories/auth-session.repository.js';
import { ApiError } from '../utils/ApiError.js';
import { accessCookie } from '../utils/authCookies.js';
import { verifyAccessToken } from '../utils/token.js';

export async function requireAuth(request, response, next) {
  const token = request.cookies[accessCookie.name];
  if (!token) throw new ApiError(401, 'Authentication is required.', 'AUTH_REQUIRED');

  const identity = verifyAccessToken(token);
  const user = await findActiveSession(identity.sessionId, identity.userId);
  if (!user) throw new ApiError(401, 'Session is invalid or expired.', 'SESSION_INVALID');

  // The optional account precondition can only narrow cookie-authenticated access.
  const expected = request.headers['x-wolfsense-account'];
  if (request.method === 'GET' && expected !== undefined) {
    if (expected !== user.id) throw new ApiError(409, 'Your session changed. Try again.', 'SESSION_CHANGED');
    response.set('X-WolfSense-Account', user.id);
  }

  request.auth = { ...identity, user };
  next();
}

export function requireAdmin(request, _response, next) {
  if (!request.auth?.user) throw new ApiError(401, 'Authentication is required.', 'AUTH_REQUIRED');
  if (request.auth.user.role !== 'ADMIN') {
    throw new ApiError(403, 'Administrator access is required.', 'ADMIN_REQUIRED');
  }
  next();
}
