import { loginUser, logoutSession, refreshSession, registerUser } from '../services/auth.service.js';
import { requestEmailVerification, verifyEmailCode } from '../services/email-verification.service.js';
import { ApiError } from '../utils/ApiError.js';
import { accessCookie, clearAuthCookies, refreshCookie, setAuthCookies } from '../utils/authCookies.js';

export async function register(request, response) {
  const user = await registerUser(request.body);

  response.status(201).json({
    success: true,
    message: 'Account created successfully.',
    data: { user },
  });
}

export async function login(request, response) {
  const session = await loginUser(request.body);
  setAuthCookies(response, session);
  response.status(200).json({
    success: true,
    message: 'Login successful.',
    data: { user: session.user },
  });
}

export function me(request, response) {
  response.status(200).json({
    success: true,
    message: 'Account retrieved successfully.',
    data: { user: request.auth.user },
  });
}

export async function refresh(request, response) {
  const result = await refreshSession(request.cookies[refreshCookie.name]);
  if (result.replay) {
    clearAuthCookies(response);
    request.log.warn({ event: 'auth_refresh_token_reuse' }, 'Refresh token reuse detected');
    throw new ApiError(401, 'Refresh token was already used. Sign in again.', 'REFRESH_TOKEN_REUSED');
  }

  setAuthCookies(response, result);
  response.status(200).json({
    success: true,
    message: 'Session refreshed successfully.',
    data: { user: result.user },
  });
}

export async function logout(request, response) {
  await logoutSession(request.cookies[refreshCookie.name], request.cookies[accessCookie.name]);
  clearAuthCookies(response);
  response.status(200).json({ success: true, message: 'Logout successful.' });
}

export async function sendVerificationOtp(request, response) {
  const data = await requestEmailVerification(request.auth.userId);
  response.status(200).json({
    success: true,
    message: data.alreadyVerified ? 'Email is already verified.' : 'Verification code sent.',
    data,
  });
}

export async function verifyEmail(request, response) {
  const { user, alreadyVerified } = await verifyEmailCode(request.auth.userId, request.body.otp);
  response.status(200).json({
    success: true,
    message: alreadyVerified ? 'Email is already verified.' : 'Email verified successfully.',
    data: { user },
  });
}
