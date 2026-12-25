# PostgreSQL database

WolfSense uses one PostgreSQL database. Application queries use the `pg` pool and parameter binding. PostgreSQL generates UUIDs and stores times as `timestamptz`. API timestamps are formatted in UTC. [Connection and transaction design](architecture.md#database-lifecycle)

## Migration inventory

| Migration file | Change |
| --- | --- |
| `1796417372097_create-users.js` | Adds users with unique, normalized email and a password hash. |
| `1796418056513_add-user-profile-fields.js` | Adds required `full_name` and nullable `email_verified_at`. Existing users get a placeholder name. |
| `1796418698657_create-auth-sessions.js` | Adds expiring sessions with a unique refresh digest and optional revocation time. |
| `1796420100000_create-auth-refresh-token-history.js` | Records consumed refresh digests for replay detection. |
| `1796422000000_create-email-verification-challenges.js` | Adds email verification code digests, expiry, and attempt state. |
| `1796424000000_create-password-reset-challenges.js` | Adds recovery challenges and a unique, separately expiring reset-token digest. |
| `1796503620027_create-monitors.js` | Adds owner-scoped monitor configuration and its list index. |
| `1796553879572_create-monitor-checks.js` | Adds target revisions, check history, and revision-aware indexes. |
| `1796572606087_add-monitor-scheduling.js` | Adds persistent due times, the active schedule constraint, and due/expiration indexes. |
| `1797638400000_create-incidents.js` | Adds incident history and enforces one open incident per monitor. |
| `1797724800000_add-incident-email-preference.js` | Adds the default-off incident email preference to users. |
| `1798156800000_add-user-role.js` | Adds required `users.role` with a check allowing only `USER` and `ADMIN`. Existing and new accounts default to `USER`. |
| `1798243200000_add-user-suspension.js` | Adds `users.is_suspended BOOLEAN NOT NULL DEFAULT FALSE` for existing and new accounts. |
| `1798329600000_admin-monitor-pause.js` | Adds `monitors.paused_by_admin BOOLEAN NOT NULL DEFAULT FALSE`. A check prevents activation while set. Rollback removes the restriction and preserves the paused state. |
| `1798416000000_app-settings.js` | Seeds one row in `app_settings`. Registration, monitoring and incident emails default to enabled. Production grants the runtime role SELECT and UPDATE on the three switches only. Rollback drops the table and its saved values. |

## Tables and constraints

| Table | Primary key and relationships | Important fields and rules |
| --- | --- | --- |
| `users` | UUID `id` | Unique `email` must be trimmed and lowercase. Required `password_hash` and trimmed name. `email_verified_at` is null until verified. Includes creation and update times. |
| `auth_sessions` | UUID `id`. Indexed `user_id` references users. | Unique `refresh_token_hash`, expiry, optional revocation, and creation and update times. |
| `auth_refresh_token_history` | SHA-256 digest `token_hash`. Indexed `session_id` references sessions. | Records `consumed_at`. The primary key also enforces replay lookup uniqueness. |
| `email_verification_challenges` | UUID `id`. `user_id` references users. | Email, OTP digest, expiry, counters, last failure, and terminal timestamps. A partial unique index permits one outstanding challenge per user. Issuance and failure indexes support quota reads. |
| `password_reset_challenges` | UUID `id`. `user_id` references users. | Separate OTP state, `otp_verified_at`, and a unique reset digest and expiry. Checks enforce valid combinations of verified, consumed, and invalidated state. Uses the same shape of outstanding-challenge and quota indexes as email verification. |
| `monitors` | UUID `id`. `user_id` references users. | Name, HTTP(S) URL, allowed interval, active state, timestamps, and positive `target_revision`. Active rows have a finite `next_check_at`. Paused rows have no due time. |
| `monitor_checks` | UUID `id` doubles as the attempt ID. `monitor_id` references monitors. | Positive target revision, manual or scheduled source, outcome, UTC timestamp, latency, duration, and safe failure code. Status and latency are nullable as a pair. Constraints tie a valid result and failure code to the outcome. |
| `incidents` | UUID `id`. `monitor_id` references monitors. | Positive target revision, lifecycle state, start and optional end time, end reason and audit timestamps. |

All listed foreign keys cascade on parent deletion. Deleting a user removes their sessions, session history, challenges and monitors. Deleting a monitor removes its observations and incidents. The API provides monitor deletion and has no account deletion endpoint.

`monitors_owner_created_id_idx` orders an owner's monitors by creation time and ID. `monitors_next_check_idx` covers active due rows. `monitor_checks_history_idx` and `monitor_checks_current_target_idx` serve all-target and one-revision history. `monitor_checks_expiration_idx` supports oldest-first cleanup. The URL can be reused, but a changed canonical target starts a new revision. Old check rows remain tied to the old revision.

## Incident history

`OPEN` requires null `ended_at` and `end_reason`. Closed incidents require an end at or after the start and a matching reason. `RESOLVED` requires `RECOVERED`. `CANCELLED` requires `MONITOR_PAUSED` or `TARGET_CHANGED`. All times are finite. Writers maintain `updated_at` at or after `created_at`. Duration is calculated from timestamps.

`incidents_open_monitor_idx` uniquely indexes open rows by monitor across revisions. `incidents_history_idx` orders each monitor's history by start time and UUID descending. Incidents retain the revision number without referencing raw checks, so check expiration preserves history. [Detection](architecture.md#incident-detection-rules) runs in the scheduled observation transaction. Rolling back this migration drops all incidents.

## Apply and inspect migrations

From `server/`, run `npm run migrate:up` before starting the API. The CLI uses an advisory lock and a transaction and records applied files in `public.pgmigrations`. API startup checks connectivity. `/ready` runs a bounded `SELECT 1`, so it can be green while schema migrations are pending.

Run the following via an authorized `psql` session for a read-only ledger check:

```sql
BEGIN READ ONLY;
SELECT name, run_on FROM public.pgmigrations ORDER BY id;
ROLLBACK;
```

If the ledger table is absent, confirm the database and schema before running migrations. `npm run migrate:down` rolls back one migration. A rollback can drop tables, columns, or stored observations. Use a reviewed backup and upgrade plan for shared environments. Migrations need schema DDL permissions. The [local setup](../README.md#getting-started) uses a non-superuser database owner. Production needs separate reviewed migration and runtime roles.

## Retention

History and statistics use a rolling horizon of up to 30 days. With execution enabled, a cleanup process deletes up to 1,000 older rows per batch using the database clock. The scheduler handles cleanup in scheduled mode. Manual-only mode uses a maintenance timer. If cleanup fails, new execution and persistence pause until maintenance succeeds. Stored attempts can be checked until their rows are removed.

Authentication tables have no automatic cleanup job. A future policy must keep consumed refresh digests for sessions that can still be used, and keep challenge issue and failure history long enough to enforce the quota windows. A usable OTP or reset credential must survive any cleanup run.

## Account alert preference

Migration 1797724800000 adds `users.incident_email_alerts_enabled BOOLEAN NOT NULL DEFAULT FALSE`. Existing and new accounts start opted out. The value persists across sessions and restarts. Rolling back drops the column and loses saved choices. Reapplying opts everyone out again.

## Administrator access

Apply all 15 migrations before running the updated API. Register and verify the account normally. Confirm the intended email with the account owner. Replace `<email>` in one of these commands from the repository root.

- Local with `server/.env` configured for the database owner — `npm --prefix server run admin:promote -- "<email>"`
- Local Compose — `docker compose run --rm --no-deps migrate node src/cli/promote-admin.js "<email>"`
- EC2 with the updated image and running database — `sudo sh deploy/compose.sh run --rm --no-deps migrate node src/cli/promote-admin.js "<email>"`

The command trims and lowercases the email. Missing, unverified and suspended accounts fail. Repeating a promotion succeeds without changing the row. Production uses the migration service's `wolf_migrator` connection. With the private ledger enabled, the migration requires `APP_DB_USER` and limits that runtime account's inserts and updates to existing application fields. Keep migrator credentials out of the backend. Rolling back drops all role assignments and restores the previous table grants.

Use the normal login page and open `/admin`. Reload an active tab to refresh role-based navigation. The API checks the current account role on every protected admin request, including requests with an older access cookie.

Migration 13 grants the production runtime role column-level UPDATE on `is_suspended`. Role writes still require the migrator. Rolling back migration 13 removes suspension state and leaves paused monitors paused. Restore a compatible API version before rollback.

For the live regression test, use a fresh empty loopback database named `wolfsense_admin_test` with the public ledger. From `server/`, set `NODE_ENV=test`, a test-only 64-hex-character `ACCESS_TOKEN_SECRET`, `DATABASE_URL` with explicit 127.0.0.1 and port, and `WOLFSENSE_ADMIN_TEST_PORT` matching that port. Run `node tests/admin.live.js` before applying any migrations.
