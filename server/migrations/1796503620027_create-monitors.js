export function up(pgm) {
  pgm.createTable('monitors', {
    id: { type: 'uuid', primaryKey: true, default: pgm.func('gen_random_uuid()') },
    user_id: {
      type: 'uuid',
      notNull: true,
      references: 'users(id)',
      referencesConstraintName: 'monitors_user_id_fkey',
      onDelete: 'CASCADE',
    },
    name: { type: 'varchar(100)', notNull: true },
    target_url: { type: 'text', notNull: true },
    interval_seconds: { type: 'integer', notNull: true, default: 300 },
    is_active: { type: 'boolean', notNull: true, default: true },
    created_at: { type: 'timestamptz', notNull: true, default: pgm.func('CURRENT_TIMESTAMP') },
    updated_at: { type: 'timestamptz', notNull: true, default: pgm.func('CURRENT_TIMESTAMP') },
  });
  pgm.addConstraint('monitors', 'monitors_name_trimmed_check', {
    check: "name <> '' AND name !~ '^[[:space:]]|[[:space:]]$'",
  });
  pgm.addConstraint('monitors', 'monitors_target_url_length_check', {
    check: 'char_length(target_url) BETWEEN 1 AND 2048',
  });
  pgm.addConstraint('monitors', 'monitors_target_url_scheme_check', {
    check: "target_url ~* '^https?://'",
  });
  pgm.addConstraint('monitors', 'monitors_interval_seconds_check', {
    check: 'interval_seconds IN (60, 300, 900, 1800, 3600)',
  });
  pgm.createIndex('monitors', ['user_id', { name: 'created_at', sort: 'DESC' }, { name: 'id', sort: 'DESC' }], {
    name: 'monitors_owner_created_id_idx',
  });
}

export function down(pgm) {
  pgm.dropTable('monitors');
}
