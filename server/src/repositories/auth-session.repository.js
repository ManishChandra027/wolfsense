import { getPool } from '../db/index.js';

export async function insertAuthSession({ id, userId, refreshTokenHash, expiresAt }) {
  const { rows } = await getPool().query(
    `INSERT INTO public.auth_sessions (id, user_id, refresh_token_hash, expires_at)
     VALUES ($1, $2, $3, $4)
     RETURNING id, expires_at AS "expiresAt"`,
    [id, userId, refreshTokenHash, expiresAt],
  );

  return rows[0];
}
