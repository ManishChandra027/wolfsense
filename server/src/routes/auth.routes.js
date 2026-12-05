import { Router } from 'express';
import { login, logout, me, refresh, register, sendVerificationOtp, verifyEmail } from '../controllers/auth.controller.js';
import {
  loginLimits, logoutLimits, refreshLimits, verificationAttemptLimits, verificationSendLimits,
} from '../middleware/auth-rate-limit.middleware.js';
import { requireAuth } from '../middleware/auth.middleware.js';
import { requireCsrfProtection } from '../middleware/csrf.middleware.js';
import {
  registrationEmailLimit,
  registrationGlobalLimit,
  registrationIpLimit,
} from '../middleware/registration-rate-limit.middleware.js';
import {
  validateLogin, validateRegistration, validateVerificationCode, validateVerificationRequest,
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

router.get('/auth/me', requireAuth, me);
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

export default router;
