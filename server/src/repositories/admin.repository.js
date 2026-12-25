import { getPool } from '../db/index.js';

export async function readAdminStats() {
  const { rows: [stats] } = await getPool().query(`
    SELECT * FROM (
      SELECT count(*)::int AS "totalUsers",
        count(*) FILTER (WHERE NOT is_suspended)::int AS "activeUsers",
        count(*) FILTER (WHERE is_suspended)::int AS "suspendedUsers"
      FROM public.users
    ) accounts CROSS JOIN (
      SELECT count(*)::int AS "totalMonitors",
        count(*) FILTER (WHERE is_active)::int AS "activeMonitors",
        count(*) FILTER (WHERE NOT is_active)::int AS "pausedMonitors"
      FROM public.monitors
    ) monitors`);
  return stats;
}

export async function readAdminUsers({ search, status, limit, cursor }) {
  const suspended = status === 'all' ? null : status === 'suspended';
  // Page accounts before joining monitors, including accounts without monitors.
  const { rows } = await getPool().query(`
    WITH page AS (
      SELECT id, full_name, email, created_at, role, email_verified_at, is_suspended
      FROM public.users
      WHERE ($1::boolean IS NULL OR is_suspended = $1)
        AND ($2::text = '' OR strpos(lower(full_name), lower($2)) > 0 OR strpos(lower(email), lower($2)) > 0)
        AND ($3::timestamptz IS NULL OR (created_at, id) < ($3, $4::uuid))
      ORDER BY created_at DESC, id DESC LIMIT $5
    )
    SELECT p.id, p.full_name AS "fullName", p.email, p.role,
      to_char(p.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS "createdAt",
      p.email_verified_at IS NOT NULL AS "isEmailVerified", p.is_suspended AS "isSuspended",
      count(m.id)::int AS "totalMonitors", count(m.id) FILTER (WHERE m.is_active)::int AS "activeMonitors"
    FROM page p LEFT JOIN public.monitors m ON m.user_id = p.id
    GROUP BY p.id, p.full_name, p.email, p.role, p.created_at, p.email_verified_at, p.is_suspended
    ORDER BY p.created_at DESC, p.id DESC`,
  [suspended, search, cursor?.createdAt ?? null, cursor?.id ?? null, limit + 1]);
  return rows;
}
