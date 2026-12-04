import { Router } from 'express';
import { login, register } from '../controllers/auth.controller.js';
import { loginLimits } from '../middleware/auth-rate-limit.middleware.js';
import { requireTrustedLoginOrigin } from '../middleware/login-origin.middleware.js';
import {
  registrationEmailLimit,
  registrationGlobalLimit,
  registrationIpLimit,
} from '../middleware/registration-rate-limit.middleware.js';
import { validateLogin, validateRegistration } from '../validations/auth.validation.js';

const router = Router();

router.post(
  '/auth/register',
  registrationGlobalLimit,
  registrationIpLimit,
  validateRegistration,
  registrationEmailLimit,
  register,
);

router.post(
  '/auth/login',
  requireTrustedLoginOrigin,
  loginLimits.process,
  loginLimits.ip,
  validateLogin,
  loginLimits.email,
  login,
);

export default router;
