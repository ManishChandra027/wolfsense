import { Router } from 'express';
import { preferences } from '../controllers/alert.controller.js';
import { listIncidents } from '../controllers/incident.controller.js';
import { validateIncidentList } from '../validations/incident.validation.js';
import { checkNow, create, get, getCheck, list, listChecks, remove, update } from '../controllers/monitor.controller.js';
import { dashboardStats, monitorStats } from '../controllers/monitor-stats.controller.js';
import { requireAuth } from '../middleware/auth.middleware.js';
import { requireCsrfProtection } from '../middleware/csrf.middleware.js';
import {
  manualCheckLimits, monitorCreationLimits, monitorMutationLimits, monitorReadLimits, monitorStatsLimits,
} from '../middleware/monitor-rate-limit.middleware.js';
import { requireVerifiedUser } from '../middleware/requireVerifiedUser.middleware.js';
import { validateMonitorStats } from '../validations/monitor-stats.validation.js';
import { validateMonitorHistory } from '../validations/monitor-history.validation.js';
import {
  handleMonitorIdDecodingError, validateCheckAttemptId, validateCreateMonitor, validateDeleteMonitor, validateListMonitors, validateManualCheck,
  validateMonitorId, validateUpdateMonitor,
} from '../validations/monitor.validation.js';
import { assertMonitoringAllowed } from '../services/monitor.service.js';

const router = Router();

function requireMonitoring(request, _response, next) {
  assertMonitoringAllowed(request.auth.user);
  next();
}

const readAccess = [
  monitorReadLimits.process,
  monitorReadLimits.ip,
  requireAuth,
  requireVerifiedUser,
  monitorReadLimits.account,
];

router.get('/monitors', readAccess, validateListMonitors, list);
router.get('/alerts/preferences', readAccess, preferences);
router.patch('/alerts/preferences', requireCsrfProtection, monitorMutationLimits.process,
  monitorMutationLimits.ip, requireAuth, requireVerifiedUser, monitorMutationLimits.account, preferences);
router.get('/incidents', readAccess, validateIncidentList, listIncidents);
const statsAccess = [
  monitorStatsLimits.process, monitorStatsLimits.ip, requireAuth, requireVerifiedUser, monitorStatsLimits.account,
];
router.get('/monitors/stats', statsAccess, validateMonitorStats, dashboardStats);
router.get('/monitors/:monitorId/stats', statsAccess, validateMonitorId, validateMonitorStats, monitorStats);
router.get('/monitors/:monitorId', readAccess, validateMonitorId, get);
router.get('/monitors/:monitorId/checks', readAccess, validateMonitorId, validateMonitorHistory, listChecks);
router.get('/monitors/:monitorId/checks/:attemptId', readAccess, validateMonitorId, validateCheckAttemptId, getCheck);
router.post('/monitors/:monitorId/checks',
  requireCsrfProtection, manualCheckLimits.process, manualCheckLimits.ip,
  requireAuth, requireVerifiedUser, requireMonitoring, manualCheckLimits.account,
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

router.patch('/monitors/:monitorId', mutationAccess, requireMonitoring, validateUpdateMonitor, update);
router.delete('/monitors/:monitorId', mutationAccess, validateDeleteMonitor, remove);

router.post(
  '/monitors',
  requireCsrfProtection,
  monitorCreationLimits.process,
  monitorCreationLimits.ip,
  requireAuth,
  requireVerifiedUser,
  requireMonitoring,
  monitorCreationLimits.account,
  validateCreateMonitor,
  create,
);

router.use('/monitors', handleMonitorIdDecodingError);

export default router;
