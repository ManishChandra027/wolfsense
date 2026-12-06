import { Router } from 'express';
import { checkNow, create, get, getCheck, list, remove, update } from '../controllers/monitor.controller.js';
import { requireAuth } from '../middleware/auth.middleware.js';
import { requireCsrfProtection } from '../middleware/csrf.middleware.js';
import { manualCheckLimits, monitorCreationLimits, monitorMutationLimits, monitorReadLimits } from '../middleware/monitor-rate-limit.middleware.js';
import { requireVerifiedUser } from '../middleware/requireVerifiedUser.middleware.js';
import {
  handleMonitorIdDecodingError, validateCheckAttemptId, validateCreateMonitor, validateDeleteMonitor, validateListMonitors, validateManualCheck,
  validateMonitorId, validateUpdateMonitor,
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
router.get('/monitors/:monitorId/checks/:attemptId', readAccess, validateMonitorId, validateCheckAttemptId, getCheck);
router.post('/monitors/:monitorId/checks',
  requireCsrfProtection, manualCheckLimits.process, manualCheckLimits.ip,
  requireAuth, requireVerifiedUser, manualCheckLimits.account,
  validateMonitorId, validateManualCheck, checkNow);

const mutationAccess = [
  requireCsrfProtection,
  monitorMutationLimits.process,
  monitorMutationLimits.ip,
  requireAuth,
  requireVerifiedUser,
  monitorMutationLimits.account,
  validateMonitorId,
];

router.patch('/monitors/:monitorId', mutationAccess, validateUpdateMonitor, update);
router.delete('/monitors/:monitorId', mutationAccess, validateDeleteMonitor, remove);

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
