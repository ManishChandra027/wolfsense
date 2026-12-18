export function up(pgm) {
  pgm.createTable('incidents', {
    id: { type: 'uuid', primaryKey: true, default: pgm.func('gen_random_uuid()') },
    monitor_id: {
      type: 'uuid',
      notNull: true,
      references: 'monitors(id)',
      referencesConstraintName: 'incidents_monitor_id_fkey',
      onDelete: 'CASCADE',
    },
    target_revision: { type: 'integer', notNull: true },
    status: { type: 'varchar(16)', notNull: true },
    started_at: { type: 'timestamptz', notNull: true },
    ended_at: { type: 'timestamptz' },
    end_reason: { type: 'varchar(32)' },
    created_at: { type: 'timestamptz', notNull: true, default: pgm.func('CURRENT_TIMESTAMP') },
    updated_at: { type: 'timestamptz', notNull: true, default: pgm.func('CURRENT_TIMESTAMP') },
  });
  pgm.addConstraint('incidents', 'incidents_target_revision_positive_check', { check: 'target_revision > 0' });
  pgm.addConstraint('incidents', 'incidents_lifecycle_check', {
    check: `(status = 'OPEN' AND ended_at IS NULL AND end_reason IS NULL)
      OR (ended_at IS NOT NULL AND end_reason IS NOT NULL AND (
        (status = 'RESOLVED' AND end_reason = 'RECOVERED')
        OR (status = 'CANCELLED' AND end_reason IN ('MONITOR_PAUSED', 'TARGET_CHANGED'))
      ))`,
  });
  pgm.addConstraint('incidents', 'incidents_timestamps_check', {
    check: `isfinite(started_at) AND (ended_at IS NULL OR (isfinite(ended_at) AND ended_at >= started_at))
      AND isfinite(created_at) AND isfinite(updated_at) AND updated_at >= created_at`,
  });
  pgm.createIndex('incidents', ['monitor_id'], {
    name: 'incidents_open_monitor_idx', unique: true, where: "status = 'OPEN'",
  });
  pgm.createIndex('incidents', ['monitor_id', { name: 'started_at', sort: 'DESC' }, { name: 'id', sort: 'DESC' }], {
    name: 'incidents_history_idx',
  });
}

export function down(pgm) {
  pgm.dropTable('incidents');
}
