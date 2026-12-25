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
