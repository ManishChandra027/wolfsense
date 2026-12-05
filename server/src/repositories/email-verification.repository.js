import { getPool } from '../db/index.js';

export async function lockVerificationUser(client, userId) {
  const { rows: [user] } = await client.query(
    `SELECT id, full_name AS "fullName", email, (email_verified_at IS NOT NULL) AS "isEmailVerified"
     FROM public.users WHERE id = $1 FOR NO KEY UPDATE`,
    [userId],
  );
  return user;
}

export async function readVerificationTime(client) {
  const { rows: [row] } = await client.query('SELECT clock_timestamp() AS now');
  return row.now;
}

export async function findRecentSends(client, userId, cutoff, limit) {
  const { rows } = await client.query(
    `SELECT id, otp_hash AS "otpHash", created_at AS "createdAt"
     FROM public.email_verification_challenges
     WHERE user_id = $1 AND created_at > $2
     ORDER BY created_at DESC, id DESC LIMIT $3`,
    [userId, cutoff, limit],
  );
  return rows;
}

export async function invalidateOutstandingChallenge(client, userId, now) {
  await client.query(
    `UPDATE public.email_verification_challenges SET invalidated_at = $2
     WHERE user_id = $1 AND consumed_at IS NULL AND invalidated_at IS NULL`,
    [userId, now],
  );
}

export async function insertVerificationChallenge(client, { id, userId, email, otpHash, now, expiresAt }) {
  await client.query(
    `INSERT INTO public.email_verification_challenges (id, user_id, email, otp_hash, created_at, expires_at)
     VALUES ($1, $2, $3, $4, $5, $6)`,
    [id, userId, email, otpHash, now, expiresAt],
  );
}

export async function invalidateFailedSend(userId, challengeId) {
  // A late mail failure cannot affect a replacement or consumed challenge.
  await getPool().query(
    `UPDATE public.email_verification_challenges SET invalidated_at = clock_timestamp()
     WHERE user_id = $1 AND id = $2 AND consumed_at IS NULL AND invalidated_at IS NULL`,
    [userId, challengeId],
  );
}

export async function findOutstandingChallenge(client, userId) {
  const { rows: [challenge] } = await client.query(
    `SELECT id, email, otp_hash AS "otpHash", attempts, expires_at AS "expiresAt"
     FROM public.email_verification_challenges
     WHERE user_id = $1 AND consumed_at IS NULL AND invalidated_at IS NULL
     FOR UPDATE`,
    [userId],
  );
  return challenge;
}

export async function countRecentFailedAttempts(client, userId, cutoff) {
  const { rows: [failures] } = await client.query(
    `SELECT COALESCE(SUM(attempts), 0)::integer AS attempts, MIN(last_failed_at) AS "oldestLastFailure"
     FROM public.email_verification_challenges WHERE user_id = $1 AND last_failed_at > $2`,
    [userId, cutoff],
  );
  return failures;
}

export async function recordIncorrectAttempt(client, id, invalidate) {
  const { rowCount } = await client.query(
    `UPDATE public.email_verification_challenges
     SET attempts = attempts + 1, last_failed_at = clock_timestamp(),
         invalidated_at = CASE WHEN $2 THEN clock_timestamp() ELSE NULL END
     WHERE id = $1 AND expires_at > clock_timestamp()`,
    [id, invalidate],
  );
  return rowCount === 1;
}

export async function consumeVerificationChallenge(client, id) {
  const { rows: [challenge] } = await client.query(
    `UPDATE public.email_verification_challenges SET consumed_at = clock_timestamp()
     WHERE id = $1 AND expires_at > clock_timestamp() RETURNING consumed_at AS "consumedAt"`,
    [id],
  );
  return challenge?.consumedAt;
}
