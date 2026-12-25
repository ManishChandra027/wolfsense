# WolfSense

[Live application](https://wolfsense.online/) · [Release notes](CHANGELOG.md) · [EC2 deployment](docs/ec2.md)

WolfSense is a web app for checking HTTP and HTTPS endpoints. It records when a check succeeds, fails, or cannot determine availability, and shows how response times change over time.

## About the project

When an API or website becomes slow, a single request only tells you what is happening now. WolfSense keeps a short history so you can compare recent results, see when problems started, and separate results for an old URL from those for its replacement.

The 4.0.0 candidate adds administrator controls to the existing Docker Compose deployment. [Upgrade from V3, verify and recover](docs/v4-upgrade.md). Live verification is pending. Production keeps outbound checks and incident emails disabled. Account verification and recovery use SMTP separately.

## Administration

Promote an existing verified, unsuspended account with the [environment-specific CLI](docs/database.md#administrator-access). Reload the dashboard. The server checks the current database role on protected requests. Signed-in regular users see Access denied at `/admin`.

- `/admin` shows usage and capacity. In `/admin/users`, suspension pauses active monitors and blocks monitoring actions. Users retain login, history and deletion access. Reactivation leaves monitors paused.
- `/admin/monitors` supports search, owner and status filters, enforced pauses, resume and confirmed permanent deletion with history. Only an administrator can lift an admin pause. Resume respects suspension and capacity.
- `/admin/settings` persists switches for registration, checks and incident emails. All start on. Authentication emails remain separate. Disabling monitoring preserves individual states. Re-enabling skips missed intervals. Email delivery still requires user opt-in and server support.
- Set positive integers `MAX_MONITORS_PER_USER` (default 2 saved, including paused) and `MAX_ACTIVE_MONITORS_GLOBAL` (default 20 active) in the backend environment or Compose env file. Existing records survive lower limits. New allocations use database locks. Manual checks retain the one-minute cooldown and target safety checks.

## Features

- Register, verify an email address, sign in, recover a password, and manage account settings.
- Create, edit, pause, resume, and delete monitors for public HTTP(S) endpoints.
- Run manual checks or schedule checks at a fixed interval. Both modes default to off.
- View uptime and response-time charts and filter up to 30 days of history by outcome, source, or target revision.
- Follow incident history by monitor and status. Opt in to downtime and recovery emails at your verified account address.
- See live dashboard changes over Socket.IO. The dashboard reads updated statistics through REST and falls back to minute polling when disconnected.
- Use the dashboard in light, dark, or system theme.

## Screenshots

These views use synthetic data from a local test database.

![WolfSense incident history with status filters](docs/images/incidents.png)

[Alert preferences](docs/images/alerts.png) · [Public landing page](docs/images/landing.png)

## Tech stack

| Part | Tools and purpose |
| --- | --- |
| Client | React and React Router for the dashboard and forms. Redux Toolkit holds the confirmed account state, Tailwind styles the interface, and Recharts renders time series. |
| API | Node.js and Express keep HTTP handling and business logic in one process. Zod validates inputs, and Pino records structured request logs. |
| Data | PostgreSQL stores accounts, sessions, schedules, observations, incidents and preferences. Parameterized SQL makes ownership checks and transactions explicit. node-pg-migrate tracks schema changes. |
| Authentication | Argon2id hashes passwords. HttpOnly cookies carry session credentials, and Nodemailer sends account and incident messages. |
| Testing | Vitest, Testing Library, and Supertest cover isolated behavior. Live scripts use disposable PostgreSQL and Chromium. |
| Deployment | Docker Compose coordinates Nginx, the API, a one-shot migration job and PostgreSQL 18. Host Nginx and Certbot provide HTTPS and WSS. |

## Architecture

```mermaid
flowchart LR
    Browser[Browser] <-->|HTTPS and WSS| Edge[Host Nginx]
    Edge <--> Web[React assets on container Nginx]
    Web <-->|REST and Socket.IO| API[Express API]
    API --> DB[(PostgreSQL 18 on persistent storage)]
    Migrate[One-shot migrations] --> DB
    API --> SMTP[SMTP provider]
    DB --> Scheduler[Scheduler in the Express process]
    API --> Engine[Shared check engine]
    Scheduler --> Engine
    Engine --> Target[Public HTTP or HTTPS endpoint]
    Engine -->|Check result| API
```

Manual and scheduled checks use the same execution rules. The scheduler saves its next due time in PostgreSQL. Each observation records the current target revision so a URL change starts a separate statistics history. [Architecture notes](docs/architecture.md)

### Incident lifecycle

Two consecutive failed scheduled checks open an incident dated to the first failure. The next eligible scheduled UP check resolves it. Pausing a monitor or changing its URL cancels the incident. Manual checks and unknown results cannot open or resolve incidents. Only committed openings and recoveries can trigger email.

The verified dashboard uses one WebSocket per tab. A private room receives a monitor ID, then the browser refetches the affected view through REST. Reconnection also refreshes the view. [WebSocket and proxy setup](docs/setup.md#dashboard-websocket)

## Project structure

```text
client/             React app and UI tests
compose.yaml        Local stack and service dependencies
compose.production.yaml  EC2 overrides
deploy/             Host Nginx, role initialization and backup tools
server/src/         Express API, services, and SQL repositories
server/migrations/  PostgreSQL migrations
server/tests/       API, transport, and database tests
docs/               API, database, design, and deployment notes
```

## Getting started

### Docker Compose quick start

Use Linux containers and Docker Compose v2.17 or newer. From the repository
root, copy `.env.example` to `.env` only if it does not exist. Fill each blank
with a different random 64-character hex value. See the
[local setup](docs/setup.md#local-stack-with-docker-compose) for key generation.

```sh
docker compose config --quiet
docker compose build backend frontend
docker compose up -d
docker compose ps -a
```

Open [the local app](http://127.0.0.1:8080). PostgreSQL must be healthy,
migrations must exit successfully and the API must report ready before Nginx
starts. `docker compose down` retains database data. Local HTTP is for loopback
use only. For source-based development, follow the steps below.

### Running from source

Use Node.js 24.15+ on the 24.x line or Node.js 26 and npm, PostgreSQL with the `psql` command-line tools, and a current browser with Web Locks support. The local setup was verified with Node.js 24.22.1 and PostgreSQL 18.

### 1. Create the database

On PowerShell or a Unix-style shell, open a PostgreSQL administrator session. If `psql` is outside your Windows PATH, use `& 'C:\Program Files\PostgreSQL\18\bin\psql.exe'` in place of `psql`.

```sh
psql -h localhost -p 5432 -U postgres -d postgres -W
```

In `psql`, create a dedicated local account. If you already have these objects, inspect and reuse them.

```sql
CREATE ROLE wolfsense_app LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE;
\password wolfsense_app
CREATE DATABASE wolfsense OWNER wolfsense_app;
\q
```

### 2. Configure the API

From the project root, enter `server/` and install dependencies. Create `.env` only on first setup.

```sh
cd server
npm ci
```

| Shell | Create configuration |
| --- | --- |
| PowerShell | `if (-not (Test-Path .env)) { Copy-Item .env.example .env }` |
| Bash or Zsh | `test -f .env \|\| cp .env.example .env` |

Set `DATABASE_URL=postgresql://wolfsense_app:YOUR_PASSWORD@localhost:5432/wolfsense` in `server/.env`. Percent-encode the username and password components where needed, for example `@` as `%40`, `#` as `%23`, and a literal `%` as `%25`. Keep this file private.

Run the following command twice to generate independent values for `ACCESS_TOKEN_SECRET` and `OTP_HMAC_SECRET`. Paste each into its own setting and keep the terminal output private. Fill in all six SMTP settings to try email verification or recovery. The API can start locally with SMTP unset.

```sh
node -e "process.stdout.write(require('node:crypto').randomBytes(32).toString('hex') + '\n')"
```

### 3. Apply migrations and start both apps

From `server/`:

```sh
npm run migrate:up
npm start
```

Use `npm run dev` in place of `npm start` for watch mode. From the project root in another terminal:

```sh
cd client
npm ci
npm run dev
```

Open [localhost:5173](http://localhost:5173). Vite forwards API requests and WebSocket upgrades to Express on port 5000. The direct API endpoints `http://localhost:5000/api/v1/health` and `/api/v1/ready` report liveness and database connectivity. Apply all fifteen migrations before use. [Promote a verified administrator](docs/database.md#administrator-access). Open **Admin Panel** for global usage and **Users** to find accounts and manage monitoring suspension. Use **Monitors** to manage individual checks and **Settings** to control registration, monitoring and incident emails globally. Upgrading from V1 adds incidents and an account preference that defaults to off. `npm run migrate:down` rolls back the latest migration and can remove data. [Database setup and rollback](docs/database.md)

## Environment variables

Set these in `server/.env` or the server process environment. Process values take precedence.

| Setting | Local value or requirement |
| --- | --- |
| `NODE_ENV`, `PORT`, `LOG_LEVEL` | Default to `development`, `5000`, and `info`. |
| `DATABASE_URL` | Required PostgreSQL URL. Contains sensitive connection credentials. |
| `ACCESS_TOKEN_SECRET` | Required sensitive signing key, 64 hex characters. |
| `OTP_HMAC_SECRET` | Required with SMTP and in production. Separate sensitive key, also 64 hex characters. |
| `AUTH_TRUSTED_ORIGINS` | Optional locally. Production requires a comma-separated list of exact HTTPS origins without trailing slashes. |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE` | Supply together with the rest of the SMTP settings. Use `false` for required STARTTLS or `true` for implicit TLS. |
| `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM` | Provider login, sensitive password, and authorized sender. All SMTP settings are required in production. |
| `INCIDENT_EMAIL_ALERTS_ENABLED` | Defaults to `false`. Local delivery requires SMTP, a verified owner and opt-in under Alerts. Production delivery is blocked. [Test configuration](docs/setup.md#local-incident-email-alerts) |
| `MONITOR_EXECUTION_ENABLED` | Defaults to `false`. Enables manual checks and history cleanup. |
| `MONITOR_SCHEDULER_ENABLED` | Defaults to `false`. Scheduled checks also require execution to be enabled. |
| `MONITOR_PRODUCTION_EGRESS_CONFIRMED` | Defaults to `false`. Required for production execution after independent network verification. This operator setting cannot check the network. |

[Configuration details and troubleshooting](docs/setup.md)

## API reference

The JSON REST API uses `/api/v1`. Authenticated endpoints use cookies. Account and monitor writes also require `X-CSRF-Protection: 1`. [Endpoints, examples, and error codes](docs/api.md)

## Testing

Install both packages first. Socket integration tests use the client dependency. Run `npm test` from `server/`. From `client/`, run `npm test`, `npm run lint`, and `npm run build`. Use `npm run preview` to inspect the static build. Preview does not forward API requests.

On slower machines, run `npm test -- --maxWorkers=3 --testTimeout=20000` to give the HTTP rate-limit checks more time.

Live suites require their own fresh PostgreSQL databases. Browser suites also use Chromium. [Live test setup](docs/setup.md#live-tests) · [Release verification](CHANGELOG.md)

## Deployment and recovery

The [EC2 guide](docs/ec2.md) covers DNS, TLS renewal, production secrets,
updates and rollback. Only host Nginx handles public web traffic. The
production stack uses a private migration ledger, a restricted runtime role
and a backend egress firewall. The [security checklist](docs/deployment-readiness.md)
explains which proxy addresses can supply client IPs.

On the configured EC2 host, `sudo sh deploy/backup.sh` creates a private
PostgreSQL dump. Run `sudo sh deploy/restore-check.sh /absolute/path/to/dump`
with a trusted backup to check recovery in a separate database. Keep encrypted
copies off-host. A persistent volume alone cannot recover a lost host.

## Known limitations

- Live delivery runs in one process with no event replay. Email is best effort and can be lost on shutdown, saturation or SMTP errors. SMTP acceptance does not guarantee inbox delivery.
- Checks and request limits run in one process. Scheduled checks can slip under load. Uptime is an estimate based on recorded samples.
- Account email requires a configured provider. The local Compose defaults omit SMTP.
- One EC2 host is a single point of failure. Test backups and review outbound controls before enabling monitoring for public targets.
