import { getPool } from '../db/index.js';

const publicMonitorColumns = `id, name, target_url AS "targetUrl", interval_seconds AS "intervalSeconds",
  is_active AS "isActive", paused_by_admin AS "pausedByAdmin", created_at AS "createdAt", updated_at AS "updatedAt"`;
const checkSnapshotColumns = `id, user_id AS "userId", target_url AS "targetUrl",
       target_revision AS "targetRevision", is_active AS "isActive"`;

const updateColumns = {
  name: 'name',
  targetUrl: 'target_url',
  intervalSeconds: 'interval_seconds',
  isActive: 'is_active',
};

export async function lockMonitorOwner(client, userId) {
  const { rows: [owner] } = await client.query(
    `SELECT (email_verified_at IS NOT NULL) AS "isEmailVerified", role, is_suspended AS "isSuspended"
     FROM public.users WHERE id = $1 FOR NO KEY UPDATE`,
    [userId],
  );
  return owner;
}

export async function lockActiveMonitors(client, userId) {
  const { rows } = await client.query(
    `SELECT ${checkSnapshotColumns} FROM public.monitors
     WHERE user_id = $1 AND is_active ORDER BY id FOR NO KEY UPDATE`, [userId],
  );
  return rows;
}

export async function countOwnerMonitors(client, userId) {
  const { rows: [{ count }] } = await client.query(
    'SELECT count(*)::integer AS count FROM public.monitors WHERE user_id = $1',
    [userId],
  );
  return count;
}

export async function countActiveForActivation(client) {
  // One transaction-scoped key shared by creation and resume. Count in a
  // separate statement so READ COMMITTED sees the previous holder's commit.
  await client.query('SELECT pg_advisory_xact_lock(43003, 1)');
  const { rows: [row] } = await client.query('SELECT count(*)::integer AS count FROM public.monitors WHERE is_active');
  return row.count;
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
  return { rows, used: await countOwnerMonitors(getPool(), userId) };
}

export async function findOwnerMonitor(userId, monitorId) {
  const { rows: [monitor] } = await getPool().query(
    `SELECT ${publicMonitorColumns}, target_revision AS "targetRevision"
     FROM public.monitors WHERE id = $1 AND user_id = $2`,
    [monitorId, userId],
  );
  return monitor;
}

// Passing a transaction client locks the current row until persistence commits.
export async function findOwnerMonitorCheckSnapshot(userId, monitorId, client, forEdit = false) {
  const { rows: [snapshot] } = await (client ?? getPool()).query(
    `SELECT ${checkSnapshotColumns}${forEdit ? ', paused_by_admin AS "pausedByAdmin"' : ''}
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

export async function updateOwnerMonitor(userId, monitorId, input, client = getPool(), adminAction = false) {
  const values = [monitorId, userId];
  const assignments = [];
  if (adminAction) assignments.push('paused_by_admin = $' + values.push(!input.isActive));
  const next = { isActive: 'is_active', targetUrl: 'target_url', intervalSeconds: 'interval_seconds' };
  for (const [field, column] of Object.entries(updateColumns)) {
    if (!Object.hasOwn(input, field)) continue;
    const parameter = '$' + values.push(input[field]);
    assignments.push(`${column} = ${parameter}`);
    if (Object.hasOwn(next, field)) next[field] = parameter;
    if (field === 'targetUrl') {
      assignments.push(`target_revision = target_revision + CASE WHEN target_url IS DISTINCT FROM ${parameter} THEN 1 ELSE 0 END`);
    }
  }
  if (next.isActive !== 'is_active' || next.targetUrl !== 'target_url' || next.intervalSeconds !== 'interval_seconds') {
    assignments.push(`next_check_at = CASE
      WHEN NOT ${next.isActive} THEN NULL
      WHEN NOT is_active OR target_url IS DISTINCT FROM ${next.targetUrl} THEN clock_timestamp()
      WHEN interval_seconds IS DISTINCT FROM ${next.intervalSeconds} THEN
        clock_timestamp() + ${next.intervalSeconds} * INTERVAL '1 second'
      ELSE next_check_at END`);
  }
  assignments.push('updated_at = clock_timestamp()');
  const { rows: [monitor] } = await client.query(
    `UPDATE public.monitors SET ${assignments.join(', ')}
     WHERE id = $1 AND user_id = $2 RETURNING ${publicMonitorColumns}`,
    values,
  );
  return monitor;
}

export async function verifyMonitorScheduleSchema() {
  await getPool().query('SELECT next_check_at FROM public.monitors LIMIT 0');
}

export async function listDueMonitorIds(limit, excludedIds) {
  const { rows } = await getPool().query(
    `SELECT m.id FROM public.monitors m JOIN public.users u ON u.id = m.user_id
     WHERE (SELECT monitoring_enabled FROM public.app_settings) AND m.is_active = true AND m.next_check_at <= statement_timestamp()
       AND u.email_verified_at IS NOT NULL AND NOT u.is_suspended AND m.id <> ALL($2::uuid[])
     ORDER BY m.next_check_at, m.id LIMIT $1`,
    [limit, excludedIds],
  );
  return rows.map(({ id }) => id);
}

export async function reserveDueMonitor(monitorId) {
  const { rows: [snapshot] } = await getPool().query(
    `UPDATE public.monitors m
     SET next_check_at = clock_timestamp() + m.interval_seconds * INTERVAL '1 second'
     WHERE m.id = $1 AND (SELECT monitoring_enabled FROM public.app_settings) AND m.is_active = true AND m.next_check_at <= statement_timestamp()
       AND EXISTS (SELECT 1 FROM public.users u WHERE u.id = m.user_id AND u.email_verified_at IS NOT NULL AND NOT u.is_suspended)
     RETURNING ${checkSnapshotColumns}`,
    [monitorId],
  );
  return snapshot;
}

export async function deleteOwnerMonitor(userId, monitorId) {
  const { rowCount } = await getPool().query(
    'DELETE FROM public.monitors WHERE id = $1 AND user_id = $2',
    [monitorId, userId],
  );
  return rowCount > 0;
}

export async function findMonitorOwnerId(monitorId) {
  const { rows: [monitor] } = await getPool().query('SELECT user_id FROM public.monitors WHERE id = $1', [monitorId]);
  return monitor?.user_id;
}
