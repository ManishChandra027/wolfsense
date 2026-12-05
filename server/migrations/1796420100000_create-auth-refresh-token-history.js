export function up(pgm) {
  pgm.createTable('auth_refresh_token_history', {
    token_hash: { type: 'text', primaryKey: true },
    session_id: { type: 'uuid', notNull: true, references: 'auth_sessions(id)', onDelete: 'CASCADE' },
    consumed_at: { type: 'timestamptz', notNull: true, default: pgm.func('NOW()') },
  });
  pgm.addConstraint('auth_refresh_token_history', 'auth_refresh_token_history_sha256_check', {
    check: "token_hash ~ '^[a-f0-9]{64}$'",
  });
  pgm.createIndex('auth_refresh_token_history', 'session_id');
}

export function down(pgm) {
  pgm.dropTable('auth_refresh_token_history');
}
