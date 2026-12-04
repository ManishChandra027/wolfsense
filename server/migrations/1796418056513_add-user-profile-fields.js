export function up(pgm) {
  pgm.addColumns('users', {
    full_name: { type: 'varchar(80)' },
    email_verified_at: { type: 'timestamptz' },
  });
  pgm.sql("UPDATE public.users SET full_name = 'Unknown User' WHERE full_name IS NULL");
  pgm.alterColumn('users', 'full_name', { notNull: true });
  pgm.addConstraint('users', 'users_full_name_valid', {
    check: 'full_name = btrim(full_name) AND char_length(full_name) >= 2',
  });
}

export function down(pgm) {
  pgm.dropConstraint('users', 'users_full_name_valid');
  pgm.dropColumns('users', ['full_name', 'email_verified_at']);
}
