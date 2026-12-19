export function up(pgm) {
  pgm.addColumn('users', {
    incident_email_alerts_enabled: { type: 'boolean', notNull: true, default: false },
  });
}

export function down(pgm) {
  pgm.dropColumn('users', 'incident_email_alerts_enabled');
}
