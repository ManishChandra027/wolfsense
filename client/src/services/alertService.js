import { z } from 'zod';
import { runForMonitorAccount } from '../features/auth/sessionCoordinator.js';
import { api } from '../lib/axios.js';

const response = z.object({
  success: z.literal(true),
  data: z.strictObject({ emailEnabled: z.boolean(), deliveryConfigured: z.boolean() }),
});

export function alertPreferences(userId, signal, emailEnabled) {
  const read = emailEnabled === undefined;
  return runForMonitorAccount(userId, async () => {
    const { headers, data } = await api.request({
      url: '/alerts/preferences', method: read ? 'get' : 'patch',
      headers: { 'X-WolfSense-Account': userId },
      ...(read ? { signal } : { data: { emailEnabled } }),
    });
    if (headers.get('X-WolfSense-Account') !== userId) throw new Error('Account mismatch');
    return response.parse(data).data;
  }, signal, read);
}
