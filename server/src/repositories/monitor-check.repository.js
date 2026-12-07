import { getPool } from '../db/index.js';
import { monitorPolicy, monitorStatsRanges } from '../config/monitor.js';

export function monitorHistoryQuery(userId, monitorId, { range, outcome, source, revision, limit, cursor }) {
  const hours = Math.min(monitorStatsRanges[range].windowHours, monitorPolicy.scheduler.retentionDays * 24);
  const values = [userId, monitorId, hours, limit + 1];
  const bind = (value) => '$' + values.push(value);
  const filters = [];
  if (revision === 'current') filters.push('c.target_revision = m.target_revision');
  if (outcome) filters.push('c.outcome = ' + bind(outcome));
  if (source) filters.push('c.source = ' + bind(source));
  if (cursor) {
    if (revision === 'current') filters.push('m.target_revision = ' + bind(cursor.targetRevision));
    filters.push(`(c.checked_at, c.id) < (${bind(cursor.checkedAt)}::timestamptz, ${bind(cursor.id)}::uuid)`);
  }
  const utc = (column) => `to_char(${column} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;
  return { values, text: `
    SELECT m.target_revision AS "targetRevision", ${utc('w.start_at')} AS "from",
      ${utc('w.end_at')} AS "to", to_jsonb(check_row) - 'sortAt' AS check
    FROM public.monitors m
    CROSS JOIN (
      SELECT statement_timestamp() - $3::integer * INTERVAL '1 hour' AS start_at,
        statement_timestamp() AS end_at
    ) w
    LEFT JOIN LATERAL (
      SELECT c.id, c.monitor_id AS "monitorId", c.source, c.outcome, c.status_code AS "statusCode",
        c.response_time_ms AS "responseTimeMs", c.duration_ms AS "durationMs", c.failure_code AS "failureCode",
        ${utc('c.checked_at')} AS "checkedAt", c.checked_at AS "sortAt",
        (c.target_revision <> m.target_revision) AS "isHistorical"
      FROM public.monitor_checks c
      WHERE c.monitor_id = m.id AND c.checked_at >= w.start_at AND c.checked_at < w.end_at
        ${filters.map((filter) => 'AND ' + filter).join('\n        ')}
      ORDER BY c.checked_at DESC, c.id DESC LIMIT $4
    ) check_row ON true
    WHERE m.user_id = $1 AND m.id = $2
    ORDER BY check_row."sortAt" DESC, check_row.id DESC`,
  };
}

export async function readOwnerMonitorHistory(userId, monitorId, options) {
  const { rows } = await getPool().query(monitorHistoryQuery(userId, monitorId, options));
  return rows;
}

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
