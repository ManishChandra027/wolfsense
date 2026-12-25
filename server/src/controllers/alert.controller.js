import { z } from 'zod';
import { readPreference, savePreference } from '../repositories/alert.repository.js';
import { deliveryConfigured } from '../services/incident-email.service.js';
import { ApiError } from '../utils/ApiError.js';

const patch = z.strictObject({ emailEnabled: z.boolean() });

export async function preferences(request, response) {
  const { userId } = request.auth;
  const expected = request.get('X-WolfSense-Account');
  if (expected !== undefined && expected !== userId) {
    throw new ApiError(409, 'Your session changed. Try again.', 'SESSION_CHANGED');
  }
  const update = request.method === 'PATCH';
  if (Object.keys(request.query).length || (update && !patch.safeParse(request.body).success)) {
    throw new ApiError(400, 'Invalid alert preferences.', 'VALIDATION_ERROR');
  }
  const saved = update ? await savePreference(userId, request.body.emailEnabled) : await readPreference(userId);
  if (!saved) throw new ApiError(403, 'Verified account required.', 'EMAIL_NOT_VERIFIED');
  response.set('X-WolfSense-Account', userId);
  response.json({
    success: true, message: update ? 'Alert preferences saved.' : 'Alert preferences retrieved.',
    data: { emailEnabled: saved.emailEnabled, deliveryConfigured: deliveryConfigured() && saved.globallyEnabled },
  });
}
