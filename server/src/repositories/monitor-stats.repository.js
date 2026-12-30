import { monitorPolicy } from '../config/monitor.js';
import { getPool } from '../db/index.js';

// Group the same eligible observations by monitor, by UTC bucket, and across the whole window.
export const monitorStatsSql = `
  WITH bounds AS (
    SELECT CURRENT_TIMESTAMP AS window_end,
      CURRENT_TIMESTAMP - $3::integer * INTERVAL '1 hour' AS window_start,
      $4::integer * INTERVAL '1 minute' AS bucket_step,
      TIMESTAMPTZ '1970-01-01 00:00:00+00' AS bucket_origin
  ),
  owned AS MATERIALIZED (
    SELECT id, name, is_active, target_revision, created_at,
      split_part(split_part(target_url, '://', 2), '?', 1) AS endpoint
    FROM public.monitors
    WHERE user_id = $1 AND ($2::uuid IS NULL OR id = $2)
  ),
  observations AS (
    SELECT c.monitor_id, c.outcome, c.source, c.response_time_ms,
      date_bin(b.bucket_step, c.checked_at, b.bucket_origin) AS bucket_start
    FROM owned m
    CROSS JOIN bounds b
    JOIN public.monitor_checks c ON c.monitor_id = m.id AND c.target_revision = m.target_revision
      AND c.checked_at >= b.window_start AND c.checked_at < b.window_end
  ),
  metrics AS MATERIALIZED (
    SELECT monitor_id, bucket_start,
      COUNT(*) AS "totalChecks",
      COUNT(*) FILTER (WHERE outcome = 'UP') AS "upChecks",
      COUNT(*) FILTER (WHERE outcome = 'DOWN') AS "downChecks",
      COUNT(*) FILTER (WHERE outcome = 'UNKNOWN') AS "unknownChecks",
      COUNT(*) FILTER (WHERE source = 'MANUAL') AS "manualChecks",
      COUNT(*) FILTER (WHERE source = 'SCHEDULED') AS "scheduledChecks",
      COUNT(response_time_ms) AS "responseSampleCount",
      ROUND(AVG(response_time_ms)) AS "averageResponseTimeMs"
    FROM observations
    GROUP BY GROUPING SETS ((), (monitor_id), (bucket_start))
  )
  SELECT to_char(b.window_start AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS "from",
    to_char(b.window_end AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS "to",
    (SELECT to_jsonb(s) - 'monitor_id' - 'bucket_start'
     FROM metrics s WHERE s.monitor_id IS NULL AND s.bucket_start IS NULL) AS summary,
    COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'id', m.id, 'name', m.name, 'isActive', m.is_active, 'targetRevision', m.target_revision,
        'endpoint', m.endpoint, 'recentChecks', COALESCE(latest.recent_checks, '[]'::jsonb),
        'latestOutcome', latest.outcome,
        'latestCheckAt', to_char(latest.checked_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
        'latestStatusCode', latest.status_code, 'latestResponseTimeMs', latest.response_time_ms,
        'latestFailureCode', latest.failure_code,
        'metrics', to_jsonb(s) - 'monitor_id' - 'bucket_start'
      ) ORDER BY m.created_at DESC, m.id DESC)
      FROM owned m
      LEFT JOIN metrics s ON s.monitor_id = m.id
      LEFT JOIN LATERAL (
        SELECT recent.*, jsonb_agg(jsonb_build_object(
          'outcome', outcome, 'source', source, 'statusCode', status_code,
          'responseTimeMs', response_time_ms, 'failureCode', failure_code,
          'checkedAt', to_char(checked_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')
        )) FILTER (WHERE checked_at >= b.window_start)
          OVER (ORDER BY checked_at, id ROWS BETWEEN UNBOUNDED PRECEDING AND UNBOUNDED FOLLOWING) AS recent_checks
        FROM (
          SELECT c.id, c.outcome, c.source, c.checked_at, c.status_code, c.response_time_ms, c.failure_code
          FROM public.monitor_checks c
          WHERE c.monitor_id = m.id AND c.target_revision = m.target_revision
            AND c.checked_at >= CASE WHEN $2::uuid IS NULL THEN b.window_start
              ELSE b.window_end - $5::integer * INTERVAL '24 hours' END
            AND c.checked_at < b.window_end
          ORDER BY c.checked_at DESC, c.id DESC LIMIT CASE WHEN $2::uuid IS NULL THEN 8 ELSE 60 END
        ) recent
        ORDER BY checked_at DESC, id DESC LIMIT 1
      ) latest ON true
    ), '[]'::jsonb) AS monitors,
    (
      SELECT jsonb_agg(jsonb_build_object(
        'bucketStart', to_char(bucket.bucket_start AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
        'metrics', to_jsonb(s) - 'monitor_id' - 'bucket_start'
      ) ORDER BY bucket.bucket_start)
      FROM generate_series(date_bin(b.bucket_step, b.window_start, b.bucket_origin),
        b.window_end, b.bucket_step) AS bucket(bucket_start)
      LEFT JOIN metrics s ON s.bucket_start = bucket.bucket_start
      WHERE bucket.bucket_start < b.window_end
    ) AS series
  FROM bounds b
`;

export async function readMonitorStats(userId, monitorId, { windowHours, bucketMinutes }) {
  const { rows: [stats] } = await getPool().query(monitorStatsSql, [
    userId, monitorId, windowHours, bucketMinutes, monitorPolicy.scheduler.retentionDays,
  ]);
  return stats;
}
