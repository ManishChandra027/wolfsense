import { getPool } from '../db/index.js';

const publicUserColumns = `u.id, u.full_name AS "fullName", u.email, u.role, u.is_suspended AS "isSuspended",
      (SELECT monitoring_enabled FROM public.app_settings) AS "monitoringEnabled",
  (u.email_verified_at IS NOT NULL) AS "isEmailVerified"`;

export async function insertAuthSession(client, { id, userId, refreshTokenHash, expiresAt }) {
  const { rows } = await client.query(
    `INSERT INTO public.auth_sessions (id, user_id, refresh_token_hash, expires_at)
     VALUES ($1, $2, $3, $4)
     RETURNING id, expires_at AS "expiresAt"`,
    [id, userId, refreshTokenHash, expiresAt],
  );

  return rows[0];
}

export async function revokeUserSessions(client, userId) {
  await client.query(
    `UPDATE public.auth_sessions
     SET revoked_at = clock_timestamp(), updated_at = clock_timestamp()
     WHERE user_id = $1 AND revoked_at IS NULL`,
    [userId],
  );
}

export async function findActiveSession(sessionId, userId) {
  const { rows } = await getPool().query(
    `SELECT ${publicUserColumns}
     FROM public.auth_sessions AS s
     JOIN public.users AS u ON u.id = s.user_id
     WHERE s.id = $1 AND s.user_id = $2
       AND s.revoked_at IS NULL AND s.expires_at > clock_timestamp()`,
    [sessionId, userId],
  );
  return rows[0];
}

export async function lockActiveSession(client, sessionId, userId) {
  const { rowCount } = await client.query(
    `WITH locked AS MATERIALIZED (
       SELECT expires_at, revoked_at FROM public.auth_sessions
       WHERE id = $1 AND user_id = $2 FOR UPDATE
     )
     SELECT 1 FROM locked WHERE revoked_at IS NULL AND expires_at > clock_timestamp()`,
    [sessionId, userId],
  );
  return rowCount === 1;
}

export async function lockSessionByRefreshHash(client, hash) {
  // Resolve the immutable ID in one snapshot. After a lock wait, PostgreSQL can
  // return the updated row even if the digest moved from current to history.
  const { rows: [row] } = await client.query(
    `SELECT s.id AS "sessionId", s.refresh_token_hash AS "refreshTokenHash",
            s.expires_at AS "expiresAt", s.revoked_at AS "revokedAt", ${publicUserColumns}
     FROM public.auth_sessions AS s
     JOIN public.users AS u ON u.id = s.user_id
     WHERE s.id = COALESCE(
       (SELECT id FROM public.auth_sessions WHERE refresh_token_hash = $1),
       (SELECT session_id FROM public.auth_refresh_token_history WHERE token_hash = $1)
     )
     FOR UPDATE OF s`,
    [hash],
  );
  if (!row) return null;

  const { sessionId, refreshTokenHash, expiresAt, revokedAt, ...user } = row;
  const isCurrent = refreshTokenHash === hash;
  if (!isCurrent) {
    // Use a fresh snapshot under the lock to confirm that rotation consumed this digest.
    const { rowCount } = await client.query(
      `SELECT 1 FROM public.auth_refresh_token_history WHERE token_hash = $1 AND session_id = $2`,
      [hash, sessionId],
    );
    if (!rowCount) return null;
  }
  return { sessionId, isCurrent, expiresAt, revokedAt, user };
}

export async function rotateRefreshHash(client, sessionId, oldHash, newHash) {
  await client.query(
    `INSERT INTO public.auth_refresh_token_history (token_hash, session_id, consumed_at)
     VALUES ($1, $2, clock_timestamp())`,
    [oldHash, sessionId],
  );
  const { rowCount } = await client.query(
    `UPDATE public.auth_sessions
     SET refresh_token_hash = $1, updated_at = clock_timestamp()
     WHERE id = $2 AND refresh_token_hash = $3
       AND revoked_at IS NULL AND expires_at > clock_timestamp()`,
    [newHash, sessionId, oldHash],
  );
  return rowCount === 1;
}

export async function revokeAuthSession(sessionId, userId, db = getPool()) {
  await db.query(
    `UPDATE public.auth_sessions
     SET revoked_at = clock_timestamp(), updated_at = clock_timestamp()
     WHERE id = $1 AND user_id = $2 AND revoked_at IS NULL`,
    [sessionId, userId],
  );
}
