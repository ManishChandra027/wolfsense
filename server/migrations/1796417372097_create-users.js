export function up(pgm) {
  pgm.createTable('users', {
    id: { type: 'uuid', primaryKey: true, default: pgm.func('gen_random_uuid()') },
    email: { type: 'varchar(254)', notNull: true },
    password_hash: { type: 'text', notNull: true },
    created_at: { type: 'timestamptz', notNull: true, default: pgm.func('CURRENT_TIMESTAMP') },
    updated_at: { type: 'timestamptz', notNull: true, default: pgm.func('CURRENT_TIMESTAMP') },
  });

  pgm.addConstraint('users', 'users_email_key', { unique: 'email' });
  pgm.addConstraint('users', 'users_email_normalized', { check: 'email = lower(btrim(email))' });
}

export function down(pgm) {
  pgm.dropTable('users');
}
