export function up(pgm) {
  pgm.createTable('password_reset_challenges', {
    id: { type: 'uuid', primaryKey: true, default: pgm.func('gen_random_uuid()') },
    user_id: { type: 'uuid', notNull: true, references: 'users(id)', onDelete: 'CASCADE' },
    email: { type: 'varchar(254)', notNull: true },
    otp_hash: { type: 'text', notNull: true },
    attempts: { type: 'integer', notNull: true, default: 0 },
    last_failed_at: { type: 'timestamptz' },
    expires_at: { type: 'timestamptz', notNull: true },
    otp_verified_at: { type: 'timestamptz' },
    reset_token_hash: { type: 'text', unique: true },
    reset_token_expires_at: { type: 'timestamptz' },
    consumed_at: { type: 'timestamptz' },
    invalidated_at: { type: 'timestamptz' },
    created_at: { type: 'timestamptz', notNull: true, default: pgm.func('NOW()') },
  });
  pgm.addConstraint('password_reset_challenges', 'password_reset_challenges_integrity_check', {
    check: `attempts >= 0 AND (attempts = 0) = (last_failed_at IS NULL)
      AND email = lower(btrim(email))
      AND otp_hash ~ '^[a-f0-9]{64}$'
      AND (otp_verified_at IS NULL) = (reset_token_hash IS NULL)
      AND (otp_verified_at IS NULL) = (reset_token_expires_at IS NULL)
      AND (reset_token_hash IS NULL OR reset_token_hash ~ '^[a-f0-9]{64}$')
      AND (otp_verified_at IS NULL OR otp_verified_at < expires_at)
      AND (reset_token_expires_at IS NULL OR reset_token_expires_at > otp_verified_at)
      AND (consumed_at IS NULL OR (otp_verified_at IS NOT NULL AND invalidated_at IS NULL))`,
  });
  pgm.createIndex('password_reset_challenges', 'user_id', {
    name: 'password_reset_challenges_outstanding_user_idx',
    unique: true,
    where: 'consumed_at IS NULL AND invalidated_at IS NULL',
  });
  pgm.createIndex('password_reset_challenges', ['user_id', 'created_at']);
  pgm.createIndex('password_reset_challenges', ['user_id', 'last_failed_at'], {
    where: 'last_failed_at IS NOT NULL',
  });
}

export function down(pgm) {
  pgm.dropTable('password_reset_challenges');
}
