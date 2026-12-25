import { getPool } from '../db/index.js';

export async function readPreference(userId) {
  const { rows } = await getPool().query(
    `SELECT incident_email_alerts_enabled AS "emailEnabled",
      (SELECT incident_emails_enabled AND monitoring_enabled FROM public.app_settings) AS "globallyEnabled"
     FROM public.users WHERE id = $1 AND email_verified_at IS NOT NULL`, [userId],
  );
  return rows[0];
}

export async function savePreference(userId, enabled) {
  const { rows } = await getPool().query(
    `UPDATE public.users SET incident_email_alerts_enabled = $2,
       updated_at = CASE WHEN incident_email_alerts_enabled <> $2 THEN now() ELSE updated_at END
     WHERE id = $1 AND email_verified_at IS NOT NULL
     RETURNING incident_email_alerts_enabled AS "emailEnabled",
      (SELECT incident_emails_enabled AND monitoring_enabled FROM public.app_settings) AS "globallyEnabled"`, [userId, enabled],
  );
  return rows[0];
}
