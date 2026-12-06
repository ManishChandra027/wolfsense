export function up(pgm) {
  pgm.addColumns('monitors', {
    target_revision: { type: 'integer', notNull: true, default: 1 },
  });
  pgm.addConstraint('monitors', 'monitors_target_revision_positive_check', { check: 'target_revision > 0' });

  pgm.createTable('monitor_checks', {
    id: { type: 'uuid', primaryKey: true, default: pgm.func('gen_random_uuid()') },
    monitor_id: {
      type: 'uuid',
      notNull: true,
      references: 'monitors(id)',
      referencesConstraintName: 'monitor_checks_monitor_id_fkey',
      onDelete: 'CASCADE',
    },
    target_revision: { type: 'integer', notNull: true },
    source: { type: 'varchar(16)', notNull: true },
    outcome: { type: 'varchar(8)', notNull: true },
    status_code: { type: 'smallint' },
    response_time_ms: { type: 'integer' },
    duration_ms: { type: 'integer', notNull: true },
    failure_code: { type: 'varchar(64)' },
    checked_at: { type: 'timestamptz', notNull: true },
  });
  pgm.addConstraint('monitor_checks', 'monitor_checks_target_revision_positive_check', { check: 'target_revision > 0' });
  pgm.addConstraint('monitor_checks', 'monitor_checks_source_check', { check: "source IN ('MANUAL', 'SCHEDULED')" });
  pgm.addConstraint('monitor_checks', 'monitor_checks_status_timing_check', {
    check: `duration_ms >= 0 AND (
      (status_code IS NULL AND response_time_ms IS NULL)
      OR (status_code IS NOT NULL AND response_time_ms IS NOT NULL
          AND status_code BETWEEN 200 AND 599 AND response_time_ms BETWEEN 0 AND duration_ms)
    )`,
  });
  // This migration is a fixed schema revision. The live suite checks parity with the runtime rules.
  pgm.addConstraint('monitor_checks', 'monitor_checks_outcome_check', {
    check: `
      (outcome = 'UP' AND status_code IS NOT NULL AND status_code BETWEEN 200 AND 299 AND failure_code IS NULL)
      OR (outcome = 'DOWN' AND failure_code IS NOT NULL AND (
        (status_code IS NOT NULL AND status_code BETWEEN 300 AND 599 AND failure_code = CASE
          WHEN status_code IN (300, 301, 302, 303, 305, 307, 308) THEN 'REDIRECT_NOT_FOLLOWED'
          ELSE 'HTTP_STATUS_ERROR'
        END)
        OR (status_code IS NULL AND failure_code IN ('DNS_NOT_FOUND', 'CONNECTION_FAILED',
          'CONNECTION_TIMEOUT', 'TLS_ERROR', 'TIMEOUT', 'RESPONSE_HEADERS_TOO_LARGE', 'INVALID_HTTP_RESPONSE'))
      ))
      OR (outcome = 'UNKNOWN' AND status_code IS NULL AND failure_code IS NOT NULL
        AND failure_code IN ('INVALID_TARGET', 'TARGET_NOT_ALLOWED', 'DNS_UNAVAILABLE', 'INTERNAL_CHECK_ERROR'))
    `,
  });
  pgm.addConstraint('monitor_checks', 'monitor_checks_checked_at_finite_check', { check: 'isfinite(checked_at)' });

  const newestFirst = [{ name: 'checked_at', sort: 'DESC' }, { name: 'id', sort: 'DESC' }];
  pgm.createIndex('monitor_checks', ['monitor_id', ...newestFirst], { name: 'monitor_checks_history_idx' });
  pgm.createIndex('monitor_checks', ['monitor_id', 'target_revision', ...newestFirst], {
    name: 'monitor_checks_current_target_idx',
  });
}

export function down(pgm) {
  pgm.dropTable('monitor_checks');
  pgm.dropConstraint('monitors', 'monitors_target_revision_positive_check');
  pgm.dropColumns('monitors', ['target_revision']);
}
