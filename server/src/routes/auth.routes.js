import { readSettings } from '../repositories/settings.repository.js';
import { Router } from 'express';
import {
  forgotPassword, login, logout, me, patchProfile, refresh, register, sendVerificationOtp, submitPasswordChange,
  submitPasswordReset, verifyEmail, verifyResetOtp,
} from '../controllers/auth.controller.js';
import {
  forgotPasswordLimits, loginLimits, logoutLimits, passwordChangeLimits, profileLimits, refreshLimits, resetOtpLimits, resetPasswordLimits,
  verificationAttemptLimits, verificationSendLimits,
} from '../middleware/auth-rate-limit.middleware.js';
import { requireAdmin, requireAuth } from '../middleware/auth.middleware.js';
import { requireCsrfProtection } from '../middleware/csrf.middleware.js';
import { requireVerifiedUser } from '../middleware/requireVerifiedUser.middleware.js';
import {
  registrationEmailLimit,
  registrationGlobalLimit,
  registrationIpLimit,
} from '../middleware/registration-rate-limit.middleware.js';
import {
  validateForgotPassword, validateLogin, validatePasswordChange, validateProfile, validateRegistration, validateResetOtp, validateResetPassword,
  validateVerificationCode, validateVerificationRequest,
} from '../validations/auth.validation.js';

const router = Router();

router.post(
  '/auth/register',
  requireCsrfProtection,
  registrationGlobalLimit,
  registrationIpLimit,
  validateRegistration,
  registrationEmailLimit,
  register,
);

router.post(
  '/auth/login',
  requireCsrfProtection,
  loginLimits.process,
  loginLimits.ip,
  validateLogin,
  loginLimits.email,
  login,
);

router.get('/auth/registration-status', async (_request, response) => {
  const { registrationEnabled } = await readSettings();
  response.json({ success: true, message: 'Registration availability retrieved.', data: { registrationEnabled } });
});

router.get('/auth/me', requireAuth, me);
router.get('/auth/admin', requireAuth, requireVerifiedUser, requireAdmin, me);
router.patch('/auth/profile', requireCsrfProtection, profileLimits.process, profileLimits.ip,
  requireAuth, profileLimits.account, requireVerifiedUser, validateProfile, patchProfile);
router.post('/auth/change-password', requireCsrfProtection, passwordChangeLimits.process, passwordChangeLimits.ip,
  requireAuth, passwordChangeLimits.account, requireVerifiedUser, validatePasswordChange, submitPasswordChange);
router.post('/auth/refresh', requireCsrfProtection, refreshLimits.process, refreshLimits.ip, refresh);
router.post('/auth/logout', requireCsrfProtection, logoutLimits.process, logoutLimits.ip, logout);

router.post(
  '/auth/send-verification-otp',
  requireCsrfProtection,
  verificationSendLimits.process,
  verificationSendLimits.ip,
  requireAuth,
  validateVerificationRequest,
  sendVerificationOtp,
);

router.post(
  '/auth/verify-email',
  requireCsrfProtection,
  verificationAttemptLimits.process,
  verificationAttemptLimits.ip,
  requireAuth,
  validateVerificationCode,
  verifyEmail,
);

router.post(
  '/auth/forgot-password',
  requireCsrfProtection,
  forgotPasswordLimits.process,
  forgotPasswordLimits.ip,
  validateForgotPassword,
  forgotPasswordLimits.email,
  forgotPassword,
);

router.post(
  '/auth/verify-reset-otp',
  requireCsrfProtection,
  resetOtpLimits.process,
  resetOtpLimits.ip,
  validateResetOtp,
  resetOtpLimits.email,
  verifyResetOtp,
);

router.post(
  '/auth/reset-password',
  requireCsrfProtection,
  resetPasswordLimits.process,
  resetPasswordLimits.ip,
  validateResetPassword,
  submitPasswordReset,
);

export default router;
