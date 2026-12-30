export function up(pgm) {
  pgm.addColumn('monitors', { paused_by_admin: { type: 'boolean', notNull: true, default: false } });
  pgm.addConstraint('monitors', 'monitors_admin_pause_check', { check: 'NOT (paused_by_admin AND is_active)' });
}

export function down(pgm) {
  pgm.dropColumn('monitors', 'paused_by_admin');
}
