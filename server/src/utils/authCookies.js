import { authPolicy } from '../config/auth.js';
import { env } from '../config/env.js';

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
