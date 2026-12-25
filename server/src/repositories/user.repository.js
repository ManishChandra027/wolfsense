import { getPool } from '../db/index.js';

export async function updateFullName(client, userId, fullName) {
  const { rows: [user] } = await client.query(
    `UPDATE public.users SET full_name = $2, updated_at = clock_timestamp() WHERE id = $1
     RETURNING id, full_name AS "fullName", email, role, is_suspended AS "isSuspended", (email_verified_at IS NOT NULL) AS "isEmailVerified"`,
    [userId, fullName],
  );
  return user;
}

export async function findPasswordHashById(userId) {
  const { rows: [user] } = await getPool().query(
    'SELECT password_hash AS "passwordHash" FROM public.users WHERE id = $1',
    [userId],
  );
  return user?.passwordHash;
}

export async function insertUser({ fullName, email, passwordHash }) {
  const { rows } = await getPool().query(
    `INSERT INTO public.users (full_name, email, password_hash)
     VALUES ($1, $2, $3)
     RETURNING id, full_name AS "fullName", email, role, is_suspended AS "isSuspended",
               (email_verified_at IS NOT NULL) AS "isEmailVerified"`,
    [fullName, email, passwordHash],
  );

  return rows[0];
}

export async function findUserForLogin(email) {
  const { rows } = await getPool().query(
    `SELECT id, password_hash AS "passwordHash" FROM public.users WHERE email = $1`,
    [email],
  );

  return rows[0];
}

export async function lockUserForLogin(client, userId) {
  const { rows: [user] } = await client.query(
    `SELECT id, full_name AS "fullName", email, role, is_suspended AS "isSuspended", password_hash AS "passwordHash",
            email_verified_at AS "emailVerifiedAt"
     FROM public.users WHERE id = $1 FOR NO KEY UPDATE`,
    [userId],
  );
  return user;
}

export async function updatePasswordHash(client, userId, passwordHash) {
  await client.query(
    'UPDATE public.users SET password_hash = $2, updated_at = clock_timestamp() WHERE id = $1',
    [userId, passwordHash],
  );
}

export async function markEmailVerified(client, userId, verifiedAt) {
  const { rows: [user] } = await client.query(
    `UPDATE public.users SET email_verified_at = $2, updated_at = $2 WHERE id = $1
     RETURNING id, full_name AS "fullName", email, role, is_suspended AS "isSuspended", (email_verified_at IS NOT NULL) AS "isEmailVerified"`,
    [userId, verifiedAt],
  );
  return user;
}

export async function setSuspension(client, userId, isSuspended) {
  await client.query(
    'UPDATE public.users SET is_suspended = $2, updated_at = clock_timestamp() WHERE id = $1',
    [userId, isSuspended],
  );
}
