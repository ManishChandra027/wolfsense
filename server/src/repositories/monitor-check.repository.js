export async function insertMonitorCheck(client, { id, monitorId, targetRevision, source, result }) {
  const { outcome, statusCode, responseTimeMs, durationMs, failureCode, checkedAt } = result;
  const { rows: [check] } = await client.query(
    `INSERT INTO public.monitor_checks
       (id, monitor_id, target_revision, source, outcome, status_code, response_time_ms, duration_ms, failure_code, checked_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::timestamptz)
     ON CONFLICT (id) DO NOTHING
     RETURNING id, monitor_id AS "monitorId", target_revision AS "targetRevision", source,
       outcome, status_code AS "statusCode", response_time_ms AS "responseTimeMs",
       duration_ms AS "durationMs", failure_code AS "failureCode",
       to_char(checked_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS "checkedAt"`,
    [id, monitorId, targetRevision, source, outcome, statusCode, responseTimeMs, durationMs, failureCode, checkedAt],
  );
  return check;
}
