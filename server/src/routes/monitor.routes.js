import { Router } from 'express';
import { create } from '../controllers/monitor.controller.js';
import { requireAuth } from '../middleware/auth.middleware.js';
import { requireCsrfProtection } from '../middleware/csrf.middleware.js';
import { monitorCreationLimits } from '../middleware/monitor-rate-limit.middleware.js';
import { requireVerifiedUser } from '../middleware/requireVerifiedUser.middleware.js';
import { validateCreateMonitor } from '../validations/monitor.validation.js';

const router = Router();

router.post(
  '/monitors',
  (_request, response, next) => {
    response.set('Cache-Control', 'no-store');
    next();
  },
  requireCsrfProtection,
  monitorCreationLimits.process,
  monitorCreationLimits.ip,
  requireAuth,
  requireVerifiedUser,
  monitorCreationLimits.account,
  validateCreateMonitor,
  create,
);

export default router;
