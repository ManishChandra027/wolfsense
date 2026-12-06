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

export const monitorStatsLimits = createAuthRateLimits({
  processLimit: 120,
  ipLimit: 60,
  accountLimit: 40,
  action: 'monitor statistics',
});

export const monitorMutationLimits = createAuthRateLimits({
  processLimit: 180,
  ipLimit: 60,
  accountLimit: 40,
  action: 'monitor mutation',
});

export const manualCheckLimits = createAuthRateLimits({
  processLimit: 30,
  ipLimit: 20,
  accountLimit: 10,
  action: 'manual monitor check',
});
