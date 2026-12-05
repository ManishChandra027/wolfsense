export const authPolicy = {
  accessTokenSeconds: 15 * 60,
  refreshSessionMs: 7 * 24 * 60 * 60 * 1_000,
  jwtAlgorithm: 'HS256',
  jwtIssuer: 'wolfsense',
  jwtAudience: 'wolfsense-api',
  csrfHeader: 'X-CSRF-Protection',
};

export const emailVerificationPolicy = {
  purpose: 'email_verification',
  otpLength: 6,
  lifetimeSeconds: 10 * 60,
  resendCooldownSeconds: 60,
  sendWindowSeconds: 60 * 60,
  maxSends: 5,
  maxChallengeAttempts: 5,
  accountAttemptWindowSeconds: 60 * 60,
  maxAccountAttempts: 10,
};
