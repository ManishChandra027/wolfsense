export function up(pgm) {
  pgm.sql(`CREATE TABLE public.app_settings (
    singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
    registration_enabled boolean NOT NULL DEFAULT true,
    monitoring_enabled boolean NOT NULL DEFAULT true,
    incident_emails_enabled boolean NOT NULL DEFAULT true
  );
  INSERT INTO public.app_settings DEFAULT VALUES;`);
  if (process.env.WOLF_PRIVATE_LEDGER === 'true') {
    const name = process.env.APP_DB_USER;
    if (!name) throw new Error('APP_DB_USER is required for production grants.');
    const runtime = '"' + name.replaceAll('"', '""') + '"';
    pgm.sql(`REVOKE ALL ON public.app_settings FROM ${runtime};
      GRANT SELECT, UPDATE (registration_enabled, monitoring_enabled, incident_emails_enabled)
      ON public.app_settings TO ${runtime};`);
  }
}

export function down(pgm) {
  pgm.dropTable('app_settings');
}
