import { Router } from 'express';
import { z } from 'zod';
import { requireAdmin, requireAuth } from '../middleware/auth.middleware.js';
import { requireCsrfProtection } from '../middleware/csrf.middleware.js';
import { requireVerifiedUser } from '../middleware/requireVerifiedUser.middleware.js';
import { validateBody } from '../middleware/validate-body.middleware.js';
import { readSettings } from '../repositories/settings.repository.js';
import { saveSettings, getAdminStats, listAdminMonitors, listAdminUsers } from '../services/admin.service.js';
import { manageMonitor } from '../services/monitor.service.js';
import { validateDeleteMonitor, validateMonitorId } from '../validations/monitor.validation.js';
import { parseMonitorQuery, parseUserQuery } from '../validations/admin.validation.js';
import { changeSuspension } from '../services/suspension.service.js';
import { ApiError } from '../utils/ApiError.js';

const router = Router();
const validateSuspension = validateBody(z.strictObject({ isSuspended: z.boolean() }), {
  isSuspended: 'Provide a boolean suspension status',
});

const adminAccess = [requireAuth, requireVerifiedUser, requireAdmin];

const settingsPatch = z.strictObject({
  registrationEnabled: z.boolean(),
  monitoringEnabled: z.boolean(),
  incidentEmailsEnabled: z.boolean(),
}).partial().refine((input) => Object.keys(input).length > 0);

router.get('/admin/settings', adminAccess, async (_request, response) => {
  response.json({ success: true, message: 'Settings retrieved.', data: await readSettings() });
});

router.patch('/admin/settings', requireCsrfProtection, adminAccess, validateBody(settingsPatch, {}),
  async (request, response) => {
    response.json({ success: true, message: 'Settings saved.', data: await saveSettings(request.body) });
  });

router.get('/admin/stats', adminAccess, async (request, response) => {
  if (Object.keys(request.query).length) throw new ApiError(400, 'Invalid statistics query.', 'VALIDATION_ERROR');
  response.json({ success: true, message: 'Statistics retrieved.', data: await getAdminStats() });
});

router.get('/admin/users', adminAccess, async (request, response) => {
  const data = await listAdminUsers(parseUserQuery(request.query));
  response.json({ success: true, message: 'Users retrieved.', data });
});

router.get('/admin/monitors', adminAccess, async (request, response) => {
  const data = await listAdminMonitors(parseMonitorQuery(request.query));
  response.json({ success: true, message: 'Monitors retrieved.', data });
});

const monitorAccess = [requireCsrfProtection, ...adminAccess, validateMonitorId, validateDeleteMonitor];
for (const action of ['pause', 'resume']) {
  router.post('/admin/monitors/:monitorId/' + action, monitorAccess, async (request, response) => {
    const monitor = await manageMonitor(request.monitorId, action);
    response.json({ success: true, message: 'Monitor updated.', data: { monitor } });
  });
}
router.delete('/admin/monitors/:monitorId', monitorAccess, async (request, response) => {
  await manageMonitor(request.monitorId, 'delete');
  response.json({ success: true, message: 'Monitor deleted.' });
});

router.patch('/admin/users/:userId/suspension', requireCsrfProtection, adminAccess,
  validateSuspension, async (request, response) => {
    const { userId } = request.params;
    if (!z.uuid().safeParse(userId).success) throw new ApiError(400, 'Invalid user ID.', 'VALIDATION_ERROR');
    const user = await changeSuspension(userId, request.body.isSuspended);
    response.json({ success: true, message: 'Suspension status saved.', data: { user } });
  });

router.use('/admin', (error, request, _response, next) => {
  if (!request.route && error instanceof URIError && error.status === 400) {
    return next(new ApiError(400, 'Invalid resource ID.', 'VALIDATION_ERROR'));
  }
  next(error);
});

export default router;
