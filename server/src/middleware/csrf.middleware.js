import { authPolicy } from '../config/auth.js';
import { env } from '../config/env.js';
import { ApiError } from '../utils/ApiError.js';

const unsafeMethods = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

export function requireCsrfProtection(request, _response, next) {
  if (!unsafeMethods.has(request.method)) return next();

  if (request.get(authPolicy.csrfHeader) !== '1') {
    throw new ApiError(403, 'CSRF protection header is required.', 'CSRF_HEADER_REQUIRED');
  }

  const origin = request.get('Origin');
  if (origin !== undefined && !env.AUTH_TRUSTED_ORIGINS.includes(origin)) {
    throw new ApiError(403, 'Request origin is not allowed.', 'UNTRUSTED_ORIGIN');
  }

  // Browser traffic uses a same-origin API. Cross-site requests are unexpected.
  if (request.get('Sec-Fetch-Site') === 'cross-site') {
    throw new ApiError(403, 'Cross-site request is not allowed.', 'CROSS_SITE_REQUEST');
  }

  next();
}
