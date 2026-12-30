export function up(pgm) {
  pgm.addColumn('users', { is_suspended: { type: 'boolean', notNull: true, default: false } });
  if (process.env.WOLF_PRIVATE_LEDGER === 'true') {
    const runtime = process.env.APP_DB_USER;
    if (!runtime) throw new Error('APP_DB_USER is required for production grants.');
    pgm.sql(`GRANT UPDATE (is_suspended) ON public.users TO "${runtime.replaceAll('"', '""')}"`);
  }
}

export function down(pgm) {
  pgm.dropColumn('users', 'is_suspended');
}
