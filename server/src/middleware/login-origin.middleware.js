import { env } from '../config/env.js';
import { ApiError } from '../utils/ApiError.js';

export function requireTrustedLoginOrigin(request, _response, next) {
  const origin = request.get('Origin');

  if (origin !== undefined && !env.AUTH_TRUSTED_ORIGINS.includes(origin)) {
    return next(new ApiError(403, 'Login origin is not allowed.', 'UNTRUSTED_ORIGIN'));
  }

  next();
}
