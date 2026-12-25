import { getPool } from '../db/index.js';

export async function readOwnerIncidents(userId, { monitorId, status, cursor, limit }) {
  const values = [userId, limit + 1];
  const bind = (value) => '$' + values.push(value);
  const conditions = ['i.monitor_id = m.id'];
  if (status) conditions.push('i.status = ' + bind(status));
  if (cursor) {
    conditions.push(`(i.started_at, i.id) < (${bind(cursor.startedAt)}::timestamptz, ${bind(cursor.id)}::uuid)`);
  }
  // A filtered, owned monitor must still produce one row when no incidents match.
  const { rows } = await getPool().query(
    `SELECT i.id, i.monitor_id AS "monitorId", m.name AS "monitorName",
       i.target_revision AS "targetRevision", i.status,
       to_char(i.started_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS "startedAt",
       to_char(i.ended_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS "endedAt",
       i.end_reason AS "endReason", (i.target_revision <> m.target_revision) AS "isHistorical"
     FROM public.monitors m
     ${monitorId ? 'LEFT JOIN' : 'JOIN'} public.incidents i ON ${conditions.join(' AND ')}
     WHERE m.user_id = $1${monitorId ? ' AND m.id = ' + bind(monitorId) : ''}
     ORDER BY i.started_at DESC, i.id DESC LIMIT $2`,
    values,
  );
  return rows;
}

export async function latestIncident(client, monitorId, targetRevision) {
  const { rows: [incident] } = await client.query(
    `SELECT status, to_char(COALESCE(ended_at, started_at) AT TIME ZONE 'UTC',
       'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS boundary
     FROM public.incidents WHERE monitor_id = $1 AND target_revision = $2
     ORDER BY started_at DESC, id DESC LIMIT 1`,
    [monitorId, targetRevision],
  );
  return incident;
}

export async function recentScheduledChecks(client, monitorId, targetRevision, limit) {
  const { rows } = await client.query(
    `SELECT id, outcome,
       to_char(checked_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS "checkedAt"
     FROM public.monitor_checks
     WHERE monitor_id = $1 AND target_revision = $2 AND source = 'SCHEDULED'
     ORDER BY checked_at DESC, id DESC LIMIT $3`,
    [monitorId, targetRevision, limit],
  );
  return rows;
}

export async function openIncident(client, monitorId, targetRevision, startedAt) {
  const { rows } = await client.query(
    `INSERT INTO public.incidents (monitor_id, target_revision, status, started_at)
     VALUES ($1, $2, 'OPEN', $3) RETURNING id, status`,
    [monitorId, targetRevision, startedAt],
  );
  return rows[0];
}

export async function resolveIncident(client, monitorId, targetRevision, checkedAt) {
  const { rows } = await client.query(
    `UPDATE public.incidents SET status = 'RESOLVED', end_reason = 'RECOVERED',
       ended_at = $3, updated_at = clock_timestamp()
     WHERE monitor_id = $1 AND target_revision = $2 AND status = 'OPEN' RETURNING id, status`,
    [monitorId, targetRevision, checkedAt],
  );
  return rows[0];
}

export async function cancelIncident(client, monitorId, reason) {
  // Include the latest scheduled observation in the cutoff even if the worker clock leads PostgreSQL.
  await client.query(
    `UPDATE public.incidents i SET status = 'CANCELLED', end_reason = $2,
       ended_at = GREATEST(clock_timestamp(), started_at, (
         SELECT checked_at FROM public.monitor_checks
         WHERE monitor_id = i.monitor_id AND target_revision = i.target_revision AND source = 'SCHEDULED'
         ORDER BY checked_at DESC, id DESC LIMIT 1
       )), updated_at = clock_timestamp()
     WHERE monitor_id = $1 AND status = 'OPEN'`,
    [monitorId, reason],
  );
}

export async function findIncidentEmail(id) {
  const { rows } = await getPool().query(
    `SELECT u.email, m.name, i.started_at AS "startedAt", i.ended_at AS "endedAt"
     FROM public.incidents i
     JOIN public.monitors m ON m.id = i.monitor_id
     JOIN public.users u ON u.id = m.user_id
     WHERE i.id = $1 AND (SELECT monitoring_enabled AND incident_emails_enabled FROM public.app_settings)
       AND i.status <> 'CANCELLED' AND NOT u.is_suspended
       AND u.incident_email_alerts_enabled AND u.email_verified_at IS NOT NULL`,
    [id],
  );
  return rows[0];
}
