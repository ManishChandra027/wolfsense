export function up(pgm) {
  pgm.createTable('email_verification_challenges', {
    id: { type: 'uuid', primaryKey: true, default: pgm.func('gen_random_uuid()') },
    user_id: { type: 'uuid', notNull: true, references: 'users(id)', onDelete: 'CASCADE' },
    email: { type: 'text', notNull: true },
    otp_hash: { type: 'text', notNull: true },
    attempts: { type: 'integer', notNull: true, default: 0 },
    last_failed_at: { type: 'timestamptz' },
    expires_at: { type: 'timestamptz', notNull: true },
    consumed_at: { type: 'timestamptz' },
    invalidated_at: { type: 'timestamptz' },
    created_at: { type: 'timestamptz', notNull: true, default: pgm.func('NOW()') },
  });
  pgm.addConstraint('email_verification_challenges', 'email_verification_challenges_integrity_check', {
    check: `attempts >= 0 AND (attempts = 0) = (last_failed_at IS NULL)
      AND otp_hash ~ '^[a-f0-9]{64}$'
      AND (consumed_at IS NULL OR invalidated_at IS NULL)`,
  });
  pgm.createIndex('email_verification_challenges', 'user_id', {
    name: 'email_verification_challenges_outstanding_user_idx',
    unique: true,
    where: 'consumed_at IS NULL AND invalidated_at IS NULL',
  });
  pgm.createIndex('email_verification_challenges', ['user_id', 'created_at']);
  pgm.createIndex('email_verification_challenges', ['user_id', 'last_failed_at'], {
    where: 'last_failed_at IS NOT NULL',
  });
}

export function down(pgm) {
  pgm.dropTable('email_verification_challenges');
}
