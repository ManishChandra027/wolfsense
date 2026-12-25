import { z } from 'zod';
import { runForMonitorAccount } from '../features/auth/sessionCoordinator.js';
import { api } from '../lib/axios.js';
import { readMonitoringData } from './monitorService.js';

const count = z.int().nonnegative();
const stats = z.object({
  totalUsers: count, activeUsers: count, suspendedUsers: count,
  totalMonitors: count, activeMonitors: count, pausedMonitors: count, activeMonitorLimit: z.int().positive(),
});
const userPage = z.object({
  users: z.array(z.object({
    id: z.uuid(), fullName: z.string(), email: z.string(), createdAt: z.iso.datetime(),
    role: z.enum(['ADMIN', 'USER']), isEmailVerified: z.boolean(), isSuspended: z.boolean(),
    totalMonitors: count, activeMonitors: count,
  })).max(20),
  pagination: z.object({ limit: z.int().positive(), hasMore: z.boolean(), nextCursor: z.string().nullable() }),
});

export const getAdminStats = (id, signal) => readMonitoringData(id, '/admin/stats', {}, stats, signal);
export const getAdminUsers = (id, params, signal) => readMonitoringData(id, '/admin/users', params, userPage, signal);

export function changeSuspension(adminId, userId, isSuspended) {
  return runForMonitorAccount(adminId, async () => {
    const { data } = await api.patch('/admin/users/' + userId + '/suspension', { isSuspended });
    if (data?.success !== true || data.data?.user?.id !== userId || data.data.user.isSuspended !== isSuspended) {
      throw new Error('Unconfirmed suspension response');
    }
  });
}
