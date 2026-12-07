import { changePassword, updateProfile } from '../services/account-settings.service.js';
import { loginUser, logoutSession, refreshSession, registerUser } from '../services/auth.service.js';
import { requestEmailVerification, verifyEmailCode } from '../services/email-verification.service.js';
import { sendPasswordChangedEmail } from '../services/mail.service.js';
import { exchangePasswordResetOtp, requestPasswordReset, resetPassword } from '../services/password-reset.service.js';
import { ApiError } from '../utils/ApiError.js';
import {
  accessCookie, clearAuthCookies, clearPasswordResetCookie, passwordResetCookie, refreshCookie, setAuthCookies, setPasswordResetCookie,
} from '../utils/authCookies.js';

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

export async function patchProfile(request, response) {
  const user = await updateProfile(request.auth.userId, request.body.fullName);
  response.status(200).json({ success: true, message: 'Profile updated successfully.', data: { user } });
}

export async function submitPasswordChange(request, response) {
  const email = await changePassword(request.auth, request.body);
  clearAuthCookies(response);
  clearPasswordResetCookie(response);
  response.status(200).json({ success: true, message: 'Password changed successfully. Sign in with your new password.' });
  // Delivery is post-commit and does not delay the confirmed response.
  try {
    if (await sendPasswordChangedEmail(email)) return;
  } catch { /* Log only the fixed event below. */ }
  request.log.warn({ event: 'password_changed_notification_failed' }, 'Password change notification failed');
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

export async function forgotPassword(request, response) {
  const event = await requestPasswordReset(request.body.email);
  if (event) request.log.warn({ event }, 'Password recovery delivery failed');

  response.status(202).json({
    success: true,
    message: 'If an account exists for this email, a password reset code will be sent.',
  });
}

export async function verifyResetOtp(request, response) {
  const { token, expiresAt } = await exchangePasswordResetOtp(request.body);
  const expiresIn = setPasswordResetCookie(response, token, expiresAt);
  if (!expiresIn) throw new ApiError(401, 'Reset credential is invalid or expired.', 'INVALID_RESET_CREDENTIAL');

  response.status(200).json({
    success: true,
    message: 'Code verified. You can now reset your password.',
    data: { expiresIn },
  });
}

export async function submitPasswordReset(request, response) {
  const { notificationFailed } = await resetPassword({
    token: request.cookies[passwordResetCookie.name],
    newPassword: request.body.newPassword,
  });
  if (notificationFailed) request.log.warn({ event: 'password_changed_notification_failed' }, 'Password change notification failed');

  clearPasswordResetCookie(response);
  clearAuthCookies(response);
  response.status(200).json({
    success: true,
    message: 'Password reset successfully. Sign in with your new password.',
  });
}
