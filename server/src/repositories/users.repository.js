import { getPool } from '../db/index.js';

export async function insertUser({ fullName, email, passwordHash }) {
  const { rows } = await getPool().query(
    `INSERT INTO public.users (full_name, email, password_hash)
     VALUES ($1, $2, $3)
     RETURNING id, full_name AS "fullName", email,
               (email_verified_at IS NOT NULL) AS "isEmailVerified"`,
    [fullName, email, passwordHash],
  );

  return rows[0];
}
