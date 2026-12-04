import { Router } from 'express';
import { register } from '../controllers/auth.controller.js';
import {
  registrationEmailLimit,
  registrationGlobalLimit,
  registrationIpLimit,
} from '../middleware/registration-rate-limit.middleware.js';
import { validateRegistration } from '../validation/register.validation.js';

const router = Router();

router.post(
  '/auth/register',
  registrationGlobalLimit,
  registrationIpLimit,
  validateRegistration,
  registrationEmailLimit,
  register,
);

export default router;
