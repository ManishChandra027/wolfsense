export const authPolicy = {
  accessTokenSeconds: 15 * 60,
  refreshSessionMs: 7 * 24 * 60 * 60 * 1_000,
  jwtAlgorithm: 'HS256',
  jwtIssuer: 'wolfsense',
  jwtAudience: 'wolfsense-api',
  csrfHeader: 'X-CSRF-Protection',
};
