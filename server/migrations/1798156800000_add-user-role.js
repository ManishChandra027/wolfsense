function runtimeRole() {
  if (process.env.WOLF_PRIVATE_LEDGER !== 'true') return null;
  const name = process.env.APP_DB_USER;
  if (!name) throw new Error('APP_DB_USER is required for production grants.');
  return '"' + name.replaceAll('"', '""') + '"';
}

export function up(pgm) {
  pgm.addColumn('users', { role: { type: 'text', notNull: true, default: 'USER' } });
  pgm.addConstraint('users', 'users_role_valid', { check: "role IN ('USER', 'ADMIN')" });

  // Replace production's table-wide writes with the existing account fields.
  const runtime = runtimeRole();
  if (runtime) {
    pgm.sql(`REVOKE INSERT, UPDATE ON public.users FROM ${runtime};
      GRANT INSERT (full_name, email, password_hash),
        UPDATE (full_name, password_hash, email_verified_at, incident_email_alerts_enabled, updated_at)
        ON public.users TO ${runtime};`);
  }
}

export function down(pgm) {
  const runtime = runtimeRole();
  pgm.dropColumn('users', 'role');
  if (runtime) pgm.sql(`GRANT INSERT, UPDATE ON public.users TO ${runtime};`);
}
