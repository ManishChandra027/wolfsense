import { updateSettings } from '../repositories/settings.repository.js';
import { cancelMonitorExecution, executingMonitorIds } from './monitor-execution.service.js';
import { monitoringSettingChanged } from './monitor-live.service.js';
import { env } from '../config/env.js';
import { readAdminMonitors, readAdminStats, readAdminUsers } from '../repositories/admin.repository.js';
import { encodeAdminCursor } from '../validations/admin.validation.js';

export async function getAdminStats() {
  return { ...await readAdminStats(), activeMonitorLimit: env.MAX_ACTIVE_MONITORS_GLOBAL };
}

function page(rows, filters, key) {
  const { limit } = filters;
  const items = rows.slice(0, limit);
  const hasMore = rows.length > limit;
  const nextCursor = hasMore ? encodeAdminCursor(items.at(-1), filters) : null;
  return { [key]: items, pagination: { limit, hasMore, nextCursor } };
}

export async function listAdminUsers(filters) {
  return page(await readAdminUsers(filters), filters, 'users');
}

export async function listAdminMonitors(filters) {
  return page(await readAdminMonitors(filters), filters, 'monitors');
}

export async function saveSettings(input) {
  const settings = await updateSettings(input);
  if (input.monitoringEnabled === false) {
    for (const id of executingMonitorIds()) cancelMonitorExecution(id);
  }
  if (input.monitoringEnabled !== undefined) monitoringSettingChanged();
  return settings;
}
