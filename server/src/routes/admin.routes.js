import { Router } from 'express';
import { z } from 'zod';
import { requireAdmin, requireAuth } from '../middleware/auth.middleware.js';
import { requireCsrfProtection } from '../middleware/csrf.middleware.js';
import { requireVerifiedUser } from '../middleware/requireVerifiedUser.middleware.js';
import { validateBody } from '../middleware/validate-body.middleware.js';
import { changeSuspension } from '../services/suspension.service.js';
import { ApiError } from '../utils/ApiError.js';

const router = Router();
const validateSuspension = validateBody(z.strictObject({ isSuspended: z.boolean() }), {
  isSuspended: 'Provide a boolean suspension status',
});

router.patch('/admin/users/:userId/suspension', requireCsrfProtection, requireAuth, requireVerifiedUser,
  requireAdmin, validateSuspension, async (request, response) => {
    const { userId } = request.params;
    if (!z.uuid().safeParse(userId).success) throw new ApiError(400, 'Invalid user ID.', 'VALIDATION_ERROR');
    const user = await changeSuspension(userId, request.body.isSuspended);
    response.json({ success: true, message: 'Suspension status saved.', data: { user } });
  });

router.use('/admin/users', (error, request, _response, next) => {
  if (!request.route && error instanceof URIError && error.status === 400) {
    return next(new ApiError(400, 'Invalid user ID.', 'VALIDATION_ERROR'));
  }
  next(error);
});

export default router;
