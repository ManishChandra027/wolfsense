import { authPolicy } from '../config/auth.js';
import { env } from '../config/env.js';

const cookieOptions = {
  httpOnly: true,
  secure: env.NODE_ENV === 'production',
  sameSite: 'lax',
};

export const accessCookie = {
  name: 'accessToken',
  options: { ...cookieOptions, path: '/api/v1' },
  maxAge: authPolicy.accessTokenSeconds * 1_000,
};

export const refreshCookie = {
  name: 'refreshToken',
  options: { ...cookieOptions, path: '/api/v1/auth' },
  maxAge: authPolicy.refreshSessionMs,
};

export function setAuthCookies(response, { accessToken, refreshToken, accessExpiresAt, refreshExpiresAt }) {
  const now = Date.now();
  response.cookie(accessCookie.name, accessToken, {
    ...accessCookie.options,
    maxAge: accessExpiresAt === undefined ? accessCookie.maxAge : Math.max(0, accessExpiresAt - now),
  }).cookie(refreshCookie.name, refreshToken, {
    ...refreshCookie.options,
    maxAge: refreshExpiresAt === undefined ? refreshCookie.maxAge : Math.max(0, refreshExpiresAt - now),
  });
}

export function clearAuthCookies(response) {
  response.clearCookie(accessCookie.name, accessCookie.options)
    .clearCookie(refreshCookie.name, refreshCookie.options);
}
