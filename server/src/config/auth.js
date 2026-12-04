import { env } from './env.js';

export const authPolicy = {
  accessTokenSeconds: 15 * 60,
  refreshSessionMs: 7 * 24 * 60 * 60 * 1_000,
  jwtAlgorithm: 'HS256',
  jwtIssuer: 'wolfsense',
  jwtAudience: 'wolfsense-api',
};

const cookieOptions = {
  httpOnly: true,
  secure: env.NODE_ENV === 'production',
  sameSite: 'lax',
};

export const accessCookie = {
  name: 'accessToken',
  options: { ...cookieOptions, path: '/api/v1', maxAge: authPolicy.accessTokenSeconds * 1_000 },
};

export const refreshCookie = {
  name: 'refreshToken',
  options: { ...cookieOptions, path: '/api/v1/auth', maxAge: authPolicy.refreshSessionMs },
};
