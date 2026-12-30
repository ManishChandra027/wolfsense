import { getPool } from '../db/index.js';

const columns = `registration_enabled AS "registrationEnabled", monitoring_enabled AS "monitoringEnabled",
  incident_emails_enabled AS "incidentEmailsEnabled"`;

export async function readSettings(client) {
  const { rows: [settings] } = await (client ?? getPool()).query(
    `SELECT ${columns} FROM public.app_settings WHERE singleton${client ? ' FOR SHARE' : ''}`,
  );
  if (!settings) throw new Error('Application settings are missing.');
  return settings;
}

export async function updateSettings({ registrationEnabled, monitoringEnabled, incidentEmailsEnabled }) {
  const { rows: [settings] } = await getPool().query(
    `UPDATE public.app_settings SET registration_enabled = coalesce($1, registration_enabled),
      monitoring_enabled = coalesce($2, monitoring_enabled),
      incident_emails_enabled = coalesce($3, incident_emails_enabled)
     WHERE singleton RETURNING ${columns}`,
    [registrationEnabled, monitoringEnabled, incidentEmailsEnabled],
  );
  if (!settings) throw new Error('Application settings are missing.');
  return settings;
}
