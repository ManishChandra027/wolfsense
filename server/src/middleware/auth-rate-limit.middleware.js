import { ipKeyGenerator, rateLimit } from 'express-rate-limit';
import { ApiError } from '../utils/ApiError.js';

const minute = 60_000;

export function createAuthRateLimits({ processLimit, ipLimit, emailLimit, accountLimit, action }) {
  const options = {
    standardHeaders: 'draft-6',
    legacyHeaders: false,
    handler(_request, _response, next) {
      next(new ApiError(429, `Too many ${action} requests. Try again later.`, 'RATE_LIMITED'));
    },
  };

  // Each limiter has a separate expiring store. The process cap bounds new keyed counters.
  return {
    process: rateLimit({
      ...options,
      windowMs: minute,
      limit: processLimit,
      keyGenerator: () => action,
    }),
    ip: rateLimit({
      ...options,
      windowMs: 15 * minute,
      limit: ipLimit,
      keyGenerator: (request) => ipKeyGenerator(request.socket.remoteAddress ?? 'unknown'),
    }),
    email: emailLimit === undefined ? undefined : rateLimit({
      ...options,
      windowMs: 15 * minute,
      limit: emailLimit,
      keyGenerator: (request) => request.body.email,
    }),
    account: accountLimit === undefined ? undefined : rateLimit({
      ...options,
      windowMs: 15 * minute,
      limit: accountLimit,
      keyGenerator: (request) => request.auth.userId,
    }),
  };
}

export const loginLimits = createAuthRateLimits({
  processLimit: 180, ipLimit: 30, emailLimit: 8, action: 'login',
});

export const refreshLimits = createAuthRateLimits({
  processLimit: 300, ipLimit: 60, action: 'refresh',
});

export const logoutLimits = createAuthRateLimits({
  processLimit: 180, ipLimit: 30, action: 'logout',
});

export const profileLimits = createAuthRateLimits({
  processLimit: 120, ipLimit: 30, accountLimit: 20, action: 'profile update',
});

export const passwordChangeLimits = createAuthRateLimits({
  processLimit: 60, ipLimit: 15, accountLimit: 5, action: 'password change',
});

export const verificationSendLimits = createAuthRateLimits({
  processLimit: 120, ipLimit: 20, action: 'verification email',
});

export const verificationAttemptLimits = createAuthRateLimits({
  processLimit: 180, ipLimit: 60, action: 'email verification',
});

export const forgotPasswordLimits = createAuthRateLimits({
  processLimit: 120, ipLimit: 20, emailLimit: 10, action: 'password recovery',
});

export const resetOtpLimits = createAuthRateLimits({
  processLimit: 180, ipLimit: 60, emailLimit: 20, action: 'reset code verification',
});

export const resetPasswordLimits = createAuthRateLimits({
  processLimit: 120, ipLimit: 20, action: 'password reset',
});
