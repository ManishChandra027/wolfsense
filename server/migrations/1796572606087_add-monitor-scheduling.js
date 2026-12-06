const dueIndex = 'monitors_next_check_idx';
const retentionIndex = 'monitor_checks_expiration_idx';
const scheduleConstraint = 'monitors_active_schedule_check';

export function up(pgm) {
  pgm.addColumns('monitors', {
    next_check_at: { type: 'timestamptz', default: pgm.func('statement_timestamp()') },
  });
  pgm.sql('UPDATE public.monitors SET next_check_at = NULL WHERE NOT is_active');
  pgm.addConstraint('monitors', scheduleConstraint, {
    check: `(is_active AND next_check_at IS NOT NULL AND isfinite(next_check_at))
      OR (NOT is_active AND next_check_at IS NULL)`,
  });
  pgm.createIndex('monitors', ['next_check_at', 'id'], { name: dueIndex, where: 'is_active = true' });
  pgm.createIndex('monitor_checks', ['checked_at', 'id'], { name: retentionIndex });
}

export function down(pgm) {
  pgm.dropIndex('monitor_checks', ['checked_at', 'id'], { name: retentionIndex });
  pgm.dropIndex('monitors', ['next_check_at', 'id'], { name: dueIndex });
  pgm.dropConstraint('monitors', scheduleConstraint);
  pgm.dropColumns('monitors', ['next_check_at']);
}
