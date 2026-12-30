# WolfSense

WolfSense is a web app for checking HTTP and HTTPS endpoints. It records when a check succeeds, fails, or cannot determine availability, and shows how response times change over time.

## About the project

When an API or website becomes slow, a single request only tells you what is happening now. WolfSense keeps a short history so you can compare recent results, see when problems started, and separate results for an old URL from those for its replacement. Version 3.0.0 is for controlled local use and portfolio demonstrations.

## Admin panel

With `server/.env` configured, run `npm --prefix server run migrate:up` from the project root before starting the updated API. [Promote a verified account](docs/database.md) with `npm --prefix server run admin:promote -- "your-email@example.com"`. Sign in or reload, then open [Admin Panel](http://localhost:5173/admin) to manage users, monitors and application settings.

The defaults in `server/.env.example` allow two monitors per account (including paused monitors) and 20 active monitors across all accounts. Set `MAX_MONITORS_PER_USER` and `MAX_ACTIVE_MONITORS_GLOBAL` in `server/.env` and restart the API to change them. Existing monitors are preserved.

## Features

- Sign in automatically after registration and verify your email. If sign-in fails, retry from the login page.
- Recover a password and manage account settings.
- Review up to 60 recent checks in the selected time range on a monitor detail page.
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

## Architecture

```mermaid
flowchart LR
    Browser[React browser client] -->|Same-origin /api/v1| API[Express API]
    API --> DB[(PostgreSQL)]
    API --> SMTP[SMTP provider]
    DB --> Scheduler[Scheduler in the Express process]
    API --> Engine[Shared check engine]
    Scheduler --> Engine
    Engine --> Target[Public HTTP or HTTPS endpoint]
    Engine -->|Check result| API
    API -->|After commit| Live[Socket.IO]
    Live -->|Monitor ID| Browser
```

Manual and scheduled checks use the same execution rules. The scheduler saves its next due time in PostgreSQL. Each observation records the current target revision so a URL change starts a separate statistics history. [Architecture notes](docs/architecture.md)

### Incident lifecycle

Two consecutive failed scheduled checks open an incident dated to the first failure. The next eligible scheduled UP check resolves it. Pausing a monitor or changing its URL cancels the incident. Manual checks and unknown results cannot open or resolve incidents. Only committed openings and recoveries can trigger email.

The verified dashboard uses one WebSocket per tab. A private room receives a monitor ID, then the browser refetches the affected view through REST. Reconnection also refreshes the view. [WebSocket and proxy setup](docs/setup.md#dashboard-websocket)

## Project structure

```text
client/             React app and UI tests
server/src/         Express API, services, and SQL repositories
server/migrations/  PostgreSQL migrations
server/tests/       API, transport, and database tests
docs/               API, database, design, and deployment notes
```

## Getting started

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

Open [localhost:5173](http://localhost:5173). Vite forwards API requests and WebSocket upgrades to Express on port 5000. The direct API endpoints `http://localhost:5000/api/v1/health` and `/api/v1/ready` report liveness and database connectivity. Apply all 15 migrations before use. Upgrading from V2 adds four admin migrations. Upgrading from V1 adds incidents and an account preference that defaults to off. `npm run migrate:down` rolls back the latest migration and can remove data. [Database setup and rollback](docs/database.md)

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

## Known limitations

- Live delivery runs in one process with no event replay. Email is best effort and can be lost on shutdown, saturation or SMTP errors. SMTP acceptance does not guarantee inbox delivery. Production Nginx and WSS have not been verified.
- Checks and request limits run in one process. Scheduled checks can slip under load. Uptime is an estimate based on recorded samples.
- Email verification and password recovery require SMTP. The release checks use fake mail. Real inbox delivery remains unverified.
- Public deployment requires HTTPS, a reviewed proxy, isolated outbound networking, and an operational backup plan. [Deployment checklist](docs/deployment-readiness.md)

## Future improvements

Docker and deployment are the next milestone. Durable retries and distributed coordination remain future work.
