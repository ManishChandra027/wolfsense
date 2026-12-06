import { getPool } from '../db/index.js';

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
export async function findOwnerManualCheck(userId, monitorId, attemptId) {
  const { rows: [check] } = await getPool().query(
    `SELECT c.id, c.monitor_id AS "monitorId", c.source, c.outcome, c.status_code AS "statusCode",
       c.response_time_ms AS "responseTimeMs", c.duration_ms AS "durationMs", c.failure_code AS "failureCode",
       to_char(c.checked_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS "checkedAt",
       (c.target_revision <> m.target_revision) AS "isHistorical"
     FROM public.monitor_checks c JOIN public.monitors m ON m.id = c.monitor_id
     WHERE m.user_id = $1 AND c.monitor_id = $2 AND c.id = $3 AND c.source = 'MANUAL'`,
    [userId, monitorId, attemptId],
  );
  return check;
}

export async function deleteExpiredMonitorChecks(retentionDays, batchSize) {
  const { rowCount } = await getPool().query(
    `WITH expired AS (
       SELECT id FROM public.monitor_checks
       WHERE checked_at < statement_timestamp() - $1::integer * INTERVAL '24 hours'
       ORDER BY checked_at, id LIMIT $2 FOR UPDATE SKIP LOCKED
     )
     DELETE FROM public.monitor_checks c USING expired WHERE c.id = expired.id`,
    [retentionDays, batchSize],
  );
  return rowCount;
}
