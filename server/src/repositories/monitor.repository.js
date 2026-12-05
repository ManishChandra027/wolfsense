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
     RETURNING id, name, target_url AS "targetUrl", interval_seconds AS "intervalSeconds",
               is_active AS "isActive", created_at AS "createdAt", updated_at AS "updatedAt"`,
    [userId, name, targetUrl, intervalSeconds],
  );
  return monitor;
}
