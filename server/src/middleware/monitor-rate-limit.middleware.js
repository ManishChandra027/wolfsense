import { createAuthRateLimits } from './auth-rate-limit.middleware.js';

export const monitorCreationLimits = createAuthRateLimits({
  processLimit: 120,
  ipLimit: 30,
  accountLimit: 20,
  action: 'monitor creation',
});

export const monitorReadLimits = createAuthRateLimits({
  processLimit: 600,
  ipLimit: 300,
  accountLimit: 180,
  action: 'monitor read',
});

export const monitorMutationLimits = createAuthRateLimits({
  processLimit: 180,
  ipLimit: 60,
  accountLimit: 40,
  action: 'monitor mutation',
});
