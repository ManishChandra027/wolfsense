import { Router } from 'express';
import { create, get, list } from '../controllers/monitor.controller.js';
import { requireAuth } from '../middleware/auth.middleware.js';
import { requireCsrfProtection } from '../middleware/csrf.middleware.js';
import { monitorCreationLimits, monitorReadLimits } from '../middleware/monitor-rate-limit.middleware.js';
import { requireVerifiedUser } from '../middleware/requireVerifiedUser.middleware.js';
import {
  handleMonitorIdDecodingError, validateCreateMonitor, validateListMonitors, validateMonitorId,
} from '../validations/monitor.validation.js';

const router = Router();

const readAccess = [
  monitorReadLimits.process,
  monitorReadLimits.ip,
  requireAuth,
  requireVerifiedUser,
  monitorReadLimits.account,
];

router.get('/monitors', readAccess, validateListMonitors, list);
router.get('/monitors/:monitorId', readAccess, validateMonitorId, get);

router.post(
  '/monitors',
  requireCsrfProtection,
  monitorCreationLimits.process,
  monitorCreationLimits.ip,
  requireAuth,
  requireVerifiedUser,
  monitorCreationLimits.account,
  validateCreateMonitor,
  create,
);

router.use('/monitors', handleMonitorIdDecodingError);

export default router;
