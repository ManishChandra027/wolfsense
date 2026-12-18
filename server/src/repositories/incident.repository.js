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
  await client.query(
    `INSERT INTO public.incidents (monitor_id, target_revision, status, started_at)
     VALUES ($1, $2, 'OPEN', $3)`,
    [monitorId, targetRevision, startedAt],
  );
}

export async function resolveIncident(client, monitorId, targetRevision, checkedAt) {
  await client.query(
    `UPDATE public.incidents SET status = 'RESOLVED', end_reason = 'RECOVERED',
       ended_at = $3, updated_at = clock_timestamp()
     WHERE monitor_id = $1 AND target_revision = $2 AND status = 'OPEN'`,
    [monitorId, targetRevision, checkedAt],
  );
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
