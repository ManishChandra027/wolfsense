import { createAuthRateLimits } from './auth-rate-limit.middleware.js';

export const {
  process: registrationGlobalLimit,
  ip: registrationIpLimit,
  email: registrationEmailLimit,
} = createAuthRateLimits({
  processLimit: 120, ipLimit: 10, emailLimit: 5, action: 'registration',
});
