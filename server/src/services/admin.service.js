import { env } from '../config/env.js';
import { readAdminStats, readAdminUsers } from '../repositories/admin.repository.js';
import { encodeUserCursor } from '../validations/admin.validation.js';

export async function getAdminStats() {
  return { ...await readAdminStats(), activeMonitorLimit: env.MAX_ACTIVE_MONITORS_GLOBAL };
}

export async function listAdminUsers(filters) {
  const rows = await readAdminUsers(filters);
  const { limit } = filters;
  const users = rows.slice(0, limit);
  const hasMore = rows.length > limit;
  const nextCursor = hasMore ? encodeUserCursor(users.at(-1), filters) : null;
  return { users, pagination: { limit, hasMore, nextCursor } };
}
