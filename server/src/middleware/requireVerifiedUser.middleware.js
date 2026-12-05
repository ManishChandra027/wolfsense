import { ApiError } from '../utils/ApiError.js';

export function requireVerifiedUser(request, _response, next) {
  if (!request.auth?.userId || !request.auth.user) {
    throw new ApiError(401, 'Authentication is required.', 'AUTH_REQUIRED');
  }
  if (request.auth.user.isEmailVerified !== true) {
    throw new ApiError(403, 'Verify your email to continue.', 'EMAIL_NOT_VERIFIED');
  }
  next();
}
