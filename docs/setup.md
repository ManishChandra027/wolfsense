# Local configuration and troubleshooting

For the separate production project, follow the [manual EC2 deployment guide](ec2.md).

Follow the [quick start](../README.md#getting-started) to create the database and run the apps. The server reads `server/.env`, and existing process variables take precedence. The client uses a relative API URL, so it needs no client environment file for local development.

## Local stack with Docker Compose

Use Docker with Linux containers and a recent Compose v2 release (2.17+).
From the repository root, copy [.env.example](../.env.example) to `.env`
if the file does not already exist. Run this command three times and put
one distinct value in each blank password or token field.

```sh
node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
```

Use simple lowercase identifiers for the database and app role and hex
passwords so they can be used directly in a PostgreSQL URL. Keep the root
`.env` private. Compose substitutes its values before starting containers.
Exported shell variables take precedence. Only the explicit service
`environment` entries reach containers. The frontend receives no secrets.
The host's `server/.env` and development database are separate.

```sh
docker compose config --quiet
docker compose build backend frontend
docker compose up -d
docker compose ps -a
docker compose logs migrate
curl http://127.0.0.1:8080/api/v1/ready
```

Open `http://127.0.0.1:8080`. Changing `FRONTEND_PORT` updates the loopback
binding and trusted origin together. Use the same host and port in the browser.
Avoid printing the full Compose configuration because it contains secrets.

### Startup and networking

1. PostgreSQL 18 initializes the project-scoped `pgdata` volume mounted at
   `/var/lib/postgresql`. The TCP readiness probe waits for the main server.
2. After the database is healthy, `migrate` runs `npm run migrate:up` using
   the same locally built image as `backend`. The existing migration lock,
   ledger and single transaction apply. Exit code 0 is expected. On failure,
   inspect the migration logs, fix the cause and rerun `docker compose up -d`.
3. Only a successful migration allows the API to start. Its normal Node
   entry point never runs migrations. The API and migrator share a URL
   assembled from the same credentials and `db:5432`.
4. Nginx starts once the database-backed `/api/v1/ready` returns success.
   It reaches `backend:5000` through Compose DNS. Only Nginx publishes a
   host port. The default network allows outbound monitoring and SMTP.

Rebuild after source or migration changes and use `up` to apply them.
Dependency gates apply to Compose startup. A standalone container restart
does not repeat those checks. Allow the API its 20-second stop grace period.

### Storage and privileges

```sh
docker compose stop
docker compose up -d
docker compose down
```

`stop` keeps containers. `down` removes this project's containers and network
but keeps its named volume. Reuse the project name to reconnect to the data.
Avoid `down -v` and volume pruning. Back up data before database changes.
For isolated tests, add `-p wolfsense-check` after `docker compose` on every
command, use a fresh project name and choose an unused frontend port.

Only `db` receives the bootstrap `postgres` administrator password. On first
initialization, `docker/init-role.sql` creates a non-superuser login with
schema usage and creation privileges. Locally the migrator and API share
that role, which owns the tables it creates. Changing the environment does
not rotate existing credentials or rerun initialization. Coordinate role
changes with PostgreSQL before updating the connection settings.

### Deployment boundaries and verification

This stack explicitly sets `NODE_ENV=development` for loopback HTTP with
HttpOnly, SameSite=Lax cookies without the Secure flag. Monitoring and email
remain disabled by default. For EC2, separate the migration owner from
the least-privilege runtime role and use production mode, HTTPS origins,
Secure cookies, all six SMTP settings and an independent OTP HMAC secret.
Keep production egress checks in place.

### Local Docker smoke results (Task 04)

Verified on Docker Desktop with Engine 29.10.2 (Linux amd64), Compose 5.8.1
and a fresh project on loopback port 18741. The commands above passed, as did
`docker compose exec -T frontend nginx -t`. Both locked installs succeeded.
The API ran as UID 1000, verified an Argon2 hash and contained the migration
files. The frontend served the Vite build without Node. Neither running
application filesystem contained an environment file.

- A deliberately failing migration in a disposable override blocked both app
  services. Removing the override allowed all 11 migrations to run as the
  non-superuser role. One Node process served the API. Only Nginx published a port.
- Headless Chrome loaded and refreshed `/monitoring-workflow`. HTML required
  revalidation, hashed JS was immutable, missing assets returned 404 and API
  errors returned JSON. A disposable user verified directly in the isolated
  database exercised login, cookie refresh, private responses and logout.
- Monitor creation, updates, reads, deletion and Socket.IO events passed.
  The same socket received another update after 80 seconds.
  Restarting the API restored the dashboard socket and triggered a REST read.
  The monitor list uses manual refresh. A loopback target was rejected.
  Manual execution returned `MONITOR_EXECUTION_DISABLED`. No external uptime
  checks or email delivery were tested.
- With `docker compose stop db`, health stayed at 200 and readiness returned
  503. After `docker compose start db`, readiness recovered to 200. Stopping
  the stack produced a successful SIGTERM shutdown and zero exit codes.
  After `down` and `up -d`, both fixture accounts and all 11 ledger entries
  persisted and readiness returned 200.

If the backend is replaced independently and gets a new IP, Nginx can keep
the previous address. A forced IP change reproduced a 502. Once the new
backend is healthy, reload the running proxy and check readiness again.

```sh
docker compose exec -T frontend nginx -t
docker compose exec -T frontend nginx -s reload
curl http://127.0.0.1:8080/api/v1/ready
```

The reload restored HTTP 200 without replacing the frontend container.

## Backend in Docker

Use Docker Engine with Linux containers and a reachable PostgreSQL 18 database.
From the repository root, build with the server directory as the context.

```sh
docker build -t wolfsense-api:task01 ./server
```

Create a private file named `wolfsense.env` outside the repository. Replace
the placeholders below. Generate each key independently with 32 random bytes
encoded as 64 hexadecimal characters. Keep the file out of version control.

```dotenv
DATABASE_URL=postgresql://<user>:<encoded-password>@<db-host>:5432/<database>
ACCESS_TOKEN_SECRET=<access-key>
OTP_HMAC_SECRET=<otp-key>
AUTH_TRUSTED_ORIGINS=https://app.example.com
SMTP_HOST=smtp.example.com
SMTP_PORT=587
SMTP_SECURE=false
SMTP_USER=<smtp-user>
SMTP_PASS=<smtp-password>
SMTP_FROM=alerts@example.com
```

Use a reachable database hostname. On Docker Desktop, `host.docker.internal`
reaches the host. For another container, attach both commands below to its
user-defined network with `--network <network>` and use its service name.
Loopback inside the API container refers to the API container itself.
For testing, use a disposable database. Startup checks connectivity but never
applies migrations. Run migrations separately with schema privileges.

```sh
docker run --rm --env-file ../wolfsense.env wolfsense-api:task01 npm run migrate:up
docker run -d --name wolfsense-api --env-file ../wolfsense.env -p 127.0.0.1:5000:5000 wolfsense-api:task01
curl http://127.0.0.1:5000/api/v1/health
curl http://127.0.0.1:5000/api/v1/ready
docker stop -t 15 wolfsense-api
docker logs wolfsense-api
docker rm wolfsense-api
```

Expect HTTP 200 from both probes and a `shutdown_complete` event after stopping.
Readiness returns 503 if PostgreSQL becomes unavailable. Production requires
HTTPS browser origins and SMTP even with monitoring disabled.

The official Node 24 Debian slim image supports Argon2's Linux glibc binaries.
Installing locked production dependencies before copying source keeps the
dependency layer reusable and includes the migration CLI. The non-root
`node` user starts Node directly so SIGTERM reaches the ten-second shutdown
handler. No compilation stage is needed for the JavaScript source.

## Frontend in Docker

Build from the repository root. Node 24 installs locked dependencies including
Vite and Tailwind before copying the application, so source edits reuse the
install layer. The Nginx Alpine stage receives only the server configuration
and generated `dist` files. The frontend needs no environment file or API URL.

```sh
docker build -t wolfsense-web:task02 ./client
```

Use a shared user-defined Docker network. The examples assume an existing
network named `wolfsense` and a backend with the network alias or service name
`backend` listening on port 5000. Nginx resolves this name when loading its
configuration, including during `nginx -t`. Start the backend first and reload
or restart Nginx if the backend IP changes.

```sh
docker run --rm --network wolfsense wolfsense-web:task02 nginx -t
docker run -d --name wolfsense-web --network wolfsense -p 127.0.0.1:8080:80 wolfsense-web:task02
```

- Open `http://127.0.0.1:8080/monitoring-workflow` to check direct navigation.
  React Router handles frontend paths through `index.html`. HTML and unversioned
  files require revalidation. Only Vite's hashed `/assets/` files get one year
  of immutable caching. Missing bundles return 404.
- Nginx forwards `/api` and `/api/...` unchanged to `backend:5000` with proxy
  caching disabled. API errors stay API responses. Socket.IO uses an HTTP/1.1
  upgrade at `/api/v1/live/` with a 75-second idle timeout.
- For HTTP integration checks use an isolated backend with the exact test origin
  allowed. Production authentication and live updates require an HTTPS origin.
  Keep production validation intact.

**Client IP quotas.** Compose sets `TRUST_COMPOSE_FRONTEND=true` only on the
API. Nginx overwrites X-Forwarded-For with the connection address. For a
single valid IP, the limiter checks that the direct peer exactly matches a
current `frontend` address from service discovery. Missing, chained or invalid
input, lookup failure and direct development use the socket peer. Express
proxy trust stays off. Only trusted services may join this network or claim
the frontend alias. See [deployment assumptions](deployment-readiness.md).

In the disposable project, ten invalid registrations through Nginx returned
400 and the eleventh returned 429 despite changing forged headers. A second
network peer retained its quota. Direct API requests also hit the same limit.
From `server`, repeat the focused checks with
`npm test -- tests/proxy-rate-limit.test.js tests/registration-rate-limit.test.js tests/env.test.js --maxWorkers=2 --testTimeout=30000`.

## Configuration details

`NODE_ENV` accepts `development`, `test`, and `production`. `PORT` is an integer from 1 to 65535. `LOG_LEVEL` accepts `trace`, `debug`, `info`, `warn`, `error`, `fatal`, or `silent`. The defaults are `development`, `5000`, and `info`. The default browser origin list allows `localhost` and `127.0.0.1` on port 5173 and the configured API port. Production requires exact HTTPS origins.

Set all six SMTP settings together with an independent OTP key. Set `SMTP_SECURE=false` for a provider's STARTTLS port, commonly 587. Set it to `true` for implicit TLS, commonly on port 465. The transport requires valid certificates. Use a sender the provider authorizes. Local startup works with SMTP unset. Verification and recovery delivery need a configured provider.

Both monitoring flags default to `false`. Enable `MONITOR_EXECUTION_ENABLED` only in a controlled environment. Set `MONITOR_SCHEDULER_ENABLED=true` as well to start scheduled checks. The application has one monitoring process. Production execution additionally requires independent egress verification before setting the confirmation flag. [Deployment checklist](deployment-readiness.md)

## Troubleshooting

| Symptom | What to check |
| --- | --- |
| PostgreSQL rejects login (`28P01`) | Run `psql -h localhost -p 5432 -U wolfsense_app -d wolfsense -W -c "SELECT 1;"`. The password prompt takes the original password. In the URL, encode reserved characters once. Check whether the shell already set `DATABASE_URL`. If the original password is rejected, ask the database owner to confirm the role and provision the intended credential. |
| PostgreSQL connection refused or timed out | Check that the service is running and listening on the URL's host and port. Verify the destination is the intended local server before retrying. |
| Database missing or permission denied | Confirm the database name, role login, `CONNECT`, and schema permissions with the database owner. The local migration role needs DDL rights. Keep application users out of superuser roles. |
| Invalid server configuration | Read the variable names in the startup error. Check for placeholders, stray whitespace or overrides, mismatched secret formats, and a partially configured SMTP group. |
| Missing relation or pending migrations | Check `public.pgmigrations` in the database the app actually uses. Readiness only checks connectivity. Apply pending migrations explicitly to the intended database after reviewing them. |
| API or Vite port in use | Free the intended port or update the API port and Vite proxy together. The default proxy targets port 5000. Vite development uses strict port 5173. Preview serves the build and has no API proxy. |
| Vite API requests fail | Check the direct `/api/v1/ready` endpoint first, then through port 5173. Keep requests on one browser origin to preserve cookies and CSRF checks. |
| OTP email is missing | Check SMTP host, TLS mode, credentials, authorized sender, provider delivery logs, and the spam folder. A provider acceptance response does not guarantee inbox delivery. Wait for the resend cooldown. |
| Verified workspace is unavailable | Sign in and finish email verification. Verify that cookies are enabled and keep the same browser origin through the flow. |
| Session is missing or expired | Sign in again. If the UI shows a connection problem, restore the API connection first and use the retry action. Browsers without Web Locks cannot perform coordinated session rotation, monitor management, account writes, or confirmed remote sign-out. |
| Check Now or automatic checks are inactive | Check both execution flags, the latest migrations, and the monitor's Active state. Scheduled checks also require a verified owner. Review logs if cleanup fails or the scheduler does not start. |
| Rate limit or monitor cooldown | Wait for `Retry-After`. A completed manual check starts a 60-second monitor cooldown. |
| Empty charts or unavailable metrics | Pick a range with observations for the current target. Without conclusive samples, uptime is unavailable. Check history for previous targets and distinguish a paused monitor from an observed failure. |
| Target revision mismatch | Refresh from Monitor Details. Configuration, statistics, and history each use their own database snapshot. Restart history at page one if its cursor belongs to an earlier revision. |
| Manual-check result is uncertain | Use **Check result** to look up the original attempt. A missing result is still unconfirmed. The client does not replay the check automatically. |

## Live tests

Use a disposable loopback PostgreSQL instance and a fresh database per script. Each script checks its expected database name and port. Start from the repository root and set `NODE_ENV=test`, `DATABASE_URL`, the guard variable below, and a test-only access key. Run the migration command first except for the suites marked **Empty**, which exercise migration changes themselves. Keep both monitoring flags off unless indicated and leave the production confirmation flag off for all local fixtures.

| Live script under `server/tests/` unless noted | Database suffix after `wolfsense_` | Port variable suffix after `WOLFSENSE_` | Database or flags |
| --- | --- | --- | --- |
| `session-lifecycle.live.js` | `session_test` | `SESSION_TEST_PORT` | Migrated |
| `email-verification.live.js` | `otp_test` | `OTP_TEST_PORT` | Migrated, fake mail |
| `password-reset.live.js` | `reset_test` | `RESET_TEST_PORT` | Migrated, fake mail |
| `monitors.live.js` | `monitors_test` | `MONITORS_TEST_PORT` | Empty |
| `monitor-create.live.js` | `monitor_api_test` | `MONITOR_API_TEST_PORT` | Migrated |
| `monitor-read.live.js` | `monitor_read_test` | `MONITOR_READ_TEST_PORT` | Migrated |
| `monitor-mutation.live.js` | `monitor_mutation_test` | `MONITOR_MUTATION_TEST_PORT` | Migrated |
| `monitor-check.live.js` | `monitor_check_test` | `MONITOR_CHECK_TEST_PORT` | Empty |
| `manual-check.live.js` | `manual_check_test` | `MANUAL_CHECK_TEST_PORT` | Migrated, execution on |
| `monitor-scheduler.live.js` | `monitor_scheduler_test` | `SCHEDULER_TEST_PORT` | Empty, execution and scheduler on |
| `monitor-stats.live.js` | `monitor_stats_test` | `STATS_TEST_PORT` | Migrated |
| `monitor-history.live.js` | `history_test` | `HISTORY_TEST_PORT` | Migrated, execution on |
| `account-settings.live.js` | `settings_test` | `SETTINGS_TEST_PORT` | Migrated, fake mail |
| `incidents.live.js` | `incidents_test` | `INCIDENTS_TEST_PORT` | Empty, V1 upgrade and rollback |
| `incident-lifecycle.live.js` | `incidents_test` | `INCIDENTS_TEST_PORT` | Fresh migrated database, simulated mail |
| `incident-read.live.js` | `incident_read_test` | `INCIDENT_READ_TEST_PORT` | Migrated, global alerts off |
| `incident-browser.live.js` | `incident_browser_test` | `INCIDENT_BROWSER_TEST_PORT` | Migrated, Chromium |
| `integrated-browser.live.js` | `integrated_test` | `INTEGRATED_TEST_PORT` | Migrated, fake mail, execution and scheduler on |
| `client/tests/dashboard.live.js` | `overview_test` | `OVERVIEW_TEST_PORT` | Migrated |
| `client/tests/monitor-details.live.js` | `details_test` | `DETAILS_TEST_PORT` | Migrated, execution on |
| `client/tests/ui-refinement.live.js` | `ui_test` | `UI_TEST_PORT` | Migrated |

For fake mail, use `SMTP_HOST=smtp.example.test`, set the rest of the SMTP group to disposable placeholders, and generate a separate fake OTP key. The relevant tests substitute a mail transport. The live monitor checks use controlled fixtures for DNS or execution where needed.

For browser suites, install `playwright-core` in a separate tooling directory and point `WOLFSENSE_BROWSER_MODULE` at its absolute module entry path. Point `WOLFSENSE_BROWSER_EXECUTABLE` at a local Chromium executable. Run each script with Node, for example `node client/tests/ui-refinement.live.js`. Optionally set `WOLFSENSE_UI_SCREENSHOTS` to save fixture captures. For the transport-only run use `npm test -- tests/health-check.test.js tests/health-check-transport.test.js` from `server/`.

## Local incident email alerts

Leave `INCIDENT_EMAIL_ALERTS_ENABLED=false` (the default) outside controlled testing. Production skips delivery even with the flag enabled. Apply the preference migration to an isolated local database. Sign in with a verified test account, open Alerts, turn on Email alerts and save. The preference defaults to off and persists even if delivery is unavailable. The former test-owner ID setting no longer restricts delivery.

1. Configure the existing SMTP_HOST, SMTP_PORT, SMTP_SECURE, SMTP_USER, SMTP_PASS, SMTP_FROM and distinct OTP_HMAC_SECRET settings with a TLS-capable test inbox. Use a harmless monitor name since it appears in both email bodies.
2. Enable local monitor execution and scheduling, set `INCIDENT_EMAIL_ALERTS_ENABLED=true` and restart. Use an approved public test endpoint you control. Let two consecutive scheduled checks fail, then restore it for a successful scheduled check. Check the test inbox for downtime and recovery messages with UTC times. Disable alerts and restart afterward.
3. For offline verification, run `npm test -- --maxWorkers=3` from server. The disposable incident lifecycle test also simulates successful downtime and recovery deliveries followed by a transport failure.

Only committed openings and recoveries trigger attempts. Manual, UNKNOWN, duplicate, discarded and repeated observations, cancellations and startup history produce no alerts. After commit, WolfSense looks up the incident, monitor and verified owner and saved opt-in again. Disabling alerts cannot cancel SMTP work already in progress. Up to three lookups and deliveries run concurrently per process with no waiting queue. Shutdown stops admission and drains within the existing ten-second deadline.

Delivery is best effort. Process termination, full capacity, missing configuration, database or SMTP errors and ambiguous commit or SMTP acceptance can lose alerts. There are no retries or replay. SMTP acceptance does not guarantee inbox delivery, ordering or exactly-once delivery.

## Dashboard WebSocket

Install dependencies in both server and client. Vite proxies the same-origin WebSocket through the API prefix. Keep the exact browser origin (including scheme and non-default port) in AUTH_TRUSTED_ORIGINS. HTTPS pages use WSS automatically. The existing access cookie covers this path. No separate WebSocket credentials or listening port are needed.

The [Nginx API location](../client/nginx.conf) already covers Socket.IO.
Preserve the same upstream, full request path, Origin, cookies, forwarding
header rules and upgrade handling when adding TLS.

Check a verified dashboard for a single 101 upgrade and the Live label. Store a check from another tab and confirm that Overview and matching details refresh without changing filters. Block the upgrade and close the socket to verify Reconnecting and visible-tab polling after 60 seconds. Unblock it to verify immediate REST reconciliation. Sign out to check cleanup.

## Monitor quotas

Set `MAX_MONITORS_PER_USER=2` and `MAX_ACTIVE_MONITORS_GLOBAL=20` in `server/.env` for direct development, the root `.env` for local Compose or `/etc/wolfsense/production.env` for EC2. These defaults apply when omitted. Both accept positive decimal integers. Restart the API or recreate the backend container to apply changes. Keep every backend on the same limits.

The account limit includes paused monitors. Global capacity counts active monitors across all roles. Reducing either limit preserves existing monitors and prevents further increases until usage drops below that limit. Pausing releases global capacity. Deletion also frees an account slot. The existing one-minute manual check cooldown and supported intervals are unchanged.
