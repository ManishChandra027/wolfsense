import { getPool } from '../db/index.js';

const publicMonitorColumns = `id, name, target_url AS "targetUrl", interval_seconds AS "intervalSeconds",
  is_active AS "isActive", created_at AS "createdAt", updated_at AS "updatedAt"`;

const updateColumns = {
  name: 'name',
  targetUrl: 'target_url',
  intervalSeconds: 'interval_seconds',
  isActive: 'is_active',
};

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

// Passing a transaction client locks the current row until persistence commits.
export async function findOwnerMonitorCheckSnapshot(userId, monitorId, client) {
  const { rows: [snapshot] } = await (client ?? getPool()).query(
    `SELECT id, user_id AS "userId", target_url AS "targetUrl",
       target_revision AS "targetRevision", is_active AS "isActive"
     FROM public.monitors WHERE id = $1 AND user_id = $2${client ? ' FOR NO KEY UPDATE' : ''}`,
    [monitorId, userId],
  );
  return snapshot;
}

export async function ownerMonitorExists(userId, monitorId) {
  const { rowCount } = await getPool().query(
    'SELECT 1 FROM public.monitors WHERE id = $1 AND user_id = $2',
    [monitorId, userId],
  );
  return rowCount > 0;
}

export async function updateOwnerMonitor(userId, monitorId, input) {
  const values = [monitorId, userId];
  const assignments = [];
  for (const [field, column] of Object.entries(updateColumns)) {
    if (!Object.hasOwn(input, field)) continue;
    const position = values.push(input[field]);
    assignments.push(`${column} = $${position}`);
    if (field === 'targetUrl') {
      assignments.push(`target_revision = target_revision + CASE WHEN target_url IS DISTINCT FROM $${position} THEN 1 ELSE 0 END`);
    }
  }
  assignments.push('updated_at = clock_timestamp()');
  const { rows: [monitor] } = await getPool().query(
    `UPDATE public.monitors SET ${assignments.join(', ')}
     WHERE id = $1 AND user_id = $2 RETURNING ${publicMonitorColumns}`,
    values,
  );
  return monitor;
}

export async function deleteOwnerMonitor(userId, monitorId) {
  const { rowCount } = await getPool().query(
    'DELETE FROM public.monitors WHERE id = $1 AND user_id = $2',
    [monitorId, userId],
  );
  return rowCount > 0;
}
