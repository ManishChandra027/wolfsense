import { authPolicy, passwordResetPolicy } from '../config/auth.js';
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

export const passwordResetCookie = {
  name: 'passwordResetToken',
  options: { ...cookieOptions, path: '/api/v1/auth/reset-password' },
};

export function setPasswordResetCookie(response, token, expiresAt) {
  const seconds = Math.floor((expiresAt.getTime() - Date.now()) / 1_000);
  const expiresIn = Math.max(0, Math.min(passwordResetPolicy.resetTokenSeconds, seconds));
  if (expiresIn > 0) {
    response.cookie(passwordResetCookie.name, token, { ...passwordResetCookie.options, maxAge: expiresIn * 1_000 });
  }
  return expiresIn;
}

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

export function clearPasswordResetCookie(response) {
  response.clearCookie(passwordResetCookie.name, passwordResetCookie.options);
}
