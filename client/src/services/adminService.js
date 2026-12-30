import { z } from 'zod';
import { runForMonitorAccount } from '../features/auth/sessionCoordinator.js';
import { api } from '../lib/axios.js';
import { readMonitoringData } from './monitorService.js';

const count = z.int().nonnegative();
const stats = z.object({
  totalUsers: count, activeUsers: count, suspendedUsers: count,
  totalMonitors: count, activeMonitors: count, pausedMonitors: count, activeMonitorLimit: z.int().positive(),
});
const pagination = z.object({ limit: z.int().positive(), hasMore: z.boolean(), nextCursor: z.string().nullable() });
const userPage = z.object({
  users: z.array(z.object({
    id: z.uuid(), fullName: z.string(), email: z.string(), createdAt: z.iso.datetime(),
    role: z.enum(['ADMIN', 'USER']), isEmailVerified: z.boolean(), isSuspended: z.boolean(),
    totalMonitors: count, activeMonitors: count,
  })).max(20),
  pagination,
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

const monitorPage = z.object({
  monitors: z.array(z.object({
    id: z.uuid(), name: z.string(), targetUrl: z.string(), createdAt: z.iso.datetime(),
    ownerId: z.uuid(), ownerName: z.string(), ownerEmail: z.string(), ownerSuspended: z.boolean(),
    intervalSeconds: z.int().positive(), isActive: z.boolean(), pausedByAdmin: z.boolean(),
    status: z.enum(['up', 'down', 'pending', 'unknown', 'paused']),
  })).max(20),
  pagination,
});

export const getAdminMonitors = (id, params, signal) =>
  readMonitoringData(id, '/admin/monitors', params, monitorPage, signal);

export function manageMonitor(adminId, id, action) {
  return runForMonitorAccount(adminId, async () => {
    const path = '/admin/monitors/' + id;
    const { data } = action === 'delete' ? await api.delete(path) : await api.post(path + '/' + action);
    if (data?.success !== true) throw new Error('Monitor change unconfirmed');
  });
}

const settings = z.strictObject({
  registrationEnabled: z.boolean(),
  monitoringEnabled: z.boolean(),
  incidentEmailsEnabled: z.boolean(),
});

export const getSettings = (id, signal) => readMonitoringData(id, '/admin/settings', {}, settings, signal);

export function updateSetting(id, key, enabled) {
  return runForMonitorAccount(id, async () => {
    const { data } = await api.patch('/admin/settings', { [key]: enabled });
    const saved = settings.parse(data?.data);
    if (data.success !== true || saved[key] !== enabled) throw new Error('Setting update unconfirmed');
    return saved;
  });
}
