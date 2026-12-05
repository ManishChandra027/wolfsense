import { getPool } from '../db/index.js';

const outstanding = 'consumed_at IS NULL AND invalidated_at IS NULL';
const validCredential = `c.reset_token_hash = $1 AND c.otp_verified_at IS NOT NULL
  AND c.reset_token_expires_at > clock_timestamp() AND c.consumed_at IS NULL AND c.invalidated_at IS NULL`;

export async function findRecoveryUser(email) {
  const { rows: [user] } = await getPool().query('SELECT id FROM public.users WHERE email = $1', [email]);
  return user;
}

export async function lockRecoveryUser(client, userId) {
  const { rows: [user] } = await client.query(
    'SELECT id, email FROM public.users WHERE id = $1 FOR NO KEY UPDATE',
    [userId],
  );
  return user;
}

export async function findRecentResetSends(client, userId, cutoff, limit) {
  const { rows } = await client.query(
    `SELECT id, otp_hash AS "otpHash", created_at AS "createdAt" FROM public.password_reset_challenges
     WHERE user_id = $1 AND created_at > $2 ORDER BY created_at DESC, id DESC LIMIT $3`,
    [userId, cutoff, limit],
  );
  return rows;
}

export async function invalidateOutstandingResets(client, userId) {
  await client.query(
    `UPDATE public.password_reset_challenges SET invalidated_at = clock_timestamp()
     WHERE user_id = $1 AND ${outstanding}`,
    [userId],
  );
}

export async function insertResetChallenge(client, { id, userId, email, otpHash, now, expiresAt }) {
  await client.query(
    `INSERT INTO public.password_reset_challenges (id, user_id, email, otp_hash, created_at, expires_at)
     VALUES ($1, $2, $3, $4, $5, $6)`,
    [id, userId, email, otpHash, now, expiresAt],
  );
}

export async function invalidateFailedResetSend(userId, id) {
  await getPool().query(
    `UPDATE public.password_reset_challenges SET invalidated_at = clock_timestamp()
     WHERE user_id = $1 AND id = $2 AND ${outstanding}`,
    [userId, id],
  );
}

export async function lockPendingResetOtp(client, userId, email) {
  const { rows: [challenge] } = await client.query(
    `SELECT id, otp_hash AS "otpHash", attempts, expires_at AS "expiresAt" FROM public.password_reset_challenges
     WHERE user_id = $1 AND email = $2 AND otp_verified_at IS NULL AND ${outstanding}
     FOR UPDATE`,
    [userId, email],
  );
  return challenge;
}

export async function countRecentResetFailures(client, userId, cutoff) {
  const { rows: [{ attempts }] } = await client.query(
    `SELECT COALESCE(SUM(attempts), 0)::integer AS attempts FROM public.password_reset_challenges
     WHERE user_id = $1 AND last_failed_at > $2`,
    [userId, cutoff],
  );
  return attempts;
}

export async function recordIncorrectResetOtp(client, id, invalidate) {
  await client.query(
    `UPDATE public.password_reset_challenges
     SET attempts = attempts + 1, last_failed_at = clock_timestamp(),
         invalidated_at = CASE WHEN $2 THEN clock_timestamp() ELSE NULL END
     WHERE id = $1 AND expires_at > clock_timestamp()`,
    [id, invalidate],
  );
}

export async function storeResetCredential(client, id, hash, now, expiresAt) {
  const { rowCount } = await client.query(
    `UPDATE public.password_reset_challenges
     SET reset_token_hash = $2, otp_verified_at = $3, reset_token_expires_at = $4
     WHERE id = $1 AND expires_at > clock_timestamp() AND otp_verified_at IS NULL AND ${outstanding}`,
    [id, hash, now, expiresAt],
  );
  return rowCount === 1;
}

export async function findResetCredential(hash) {
  const { rows: [credential] } = await getPool().query(
    `SELECT c.id, c.user_id AS "userId" FROM public.password_reset_challenges c
     JOIN public.users u ON u.id = c.user_id AND u.email = c.email
     WHERE ${validCredential}`,
    [hash],
  );
  return credential;
}

export async function lockResetCredential(client, hash, id, userId, email) {
  const { rows: [credential] } = await client.query(
    `SELECT c.id FROM public.password_reset_challenges c
     WHERE ${validCredential} AND c.id = $2 AND c.user_id = $3 AND c.email = $4 FOR UPDATE OF c`,
    [hash, id, userId, email],
  );
  return credential;
}

export async function consumeResetCredential(client, id) {
  const { rows: [challenge] } = await client.query(
    `UPDATE public.password_reset_challenges SET consumed_at = clock_timestamp()
     WHERE id = $1 AND reset_token_expires_at > clock_timestamp() AND ${outstanding}
     RETURNING consumed_at AS "consumedAt"`,
    [id],
  );
  return challenge?.consumedAt;
}
