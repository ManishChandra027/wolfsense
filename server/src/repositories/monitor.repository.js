import { getPool } from '../db/index.js';

const publicMonitorColumns = `id, name, target_url AS "targetUrl", interval_seconds AS "intervalSeconds",
  is_active AS "isActive", created_at AS "createdAt", updated_at AS "updatedAt"`;

export async function lockMonitorOwner(client, userId) {
  const { rows: [owner] } = await client.query(
    `SELECT (email_verified_at IS NOT NULL) AS "isEmailVerified"
     FROM public.users WHERE id = $1 FOR NO KEY UPDATE`,
    [userId],
  );
  return owner;
}

export async function countOwnerMonitors(client, userId) {
  const { rows: [{ count }] } = await client.query(
    'SELECT count(*)::integer AS count FROM public.monitors WHERE user_id = $1',
    [userId],
  );
  return count;
}

export async function insertMonitor(client, userId, { name, targetUrl, intervalSeconds }) {
  const { rows: [monitor] } = await client.query(
    `INSERT INTO public.monitors (user_id, name, target_url, interval_seconds)
     VALUES ($1, $2, $3, $4)
     RETURNING ${publicMonitorColumns}`,
    [userId, name, targetUrl, intervalSeconds],
  );
  return monitor;
}

export async function listOwnerMonitors(userId, { rowLimit, isActive, before }) {
  const values = [userId];
  const conditions = ['user_id = $1'];
  if (isActive !== undefined) {
    const active = values.push(isActive);
    conditions.push(`is_active = $${active}`);
  }
  if (before) {
    const timestamp = values.push(before.createdAt);
    const id = values.push(before.id);
    conditions.push(`(created_at, id) < ($${timestamp}::timestamptz, $${id}::uuid)`);
  }
  const limit = values.push(rowLimit);
  const { rows } = await getPool().query(
    `SELECT ${publicMonitorColumns},
       to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS "cursorCreatedAt"
     FROM public.monitors WHERE ${conditions.join(' AND ')}
     ORDER BY created_at DESC, id DESC LIMIT $${limit}`,
    values,
  );
  return rows;
}

export async function findOwnerMonitor(userId, monitorId) {
  const { rows: [monitor] } = await getPool().query(
    `SELECT ${publicMonitorColumns} FROM public.monitors WHERE id = $1 AND user_id = $2`,
    [monitorId, userId],
  );
  return monitor;
}
