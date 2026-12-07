# WolfSense

WolfSense is a planned application monitoring and DevOps platform for developers and operators.

## Problem

Small teams often discover outages from users and have to piece together availability, response times, and deployment context across separate tools. That delays detection and makes incidents harder to investigate.

## Vision

Start with a reliable view of whether applications are up and how they respond. Over time, connect monitoring with incidents, deployments, and infrastructure signals so teams can investigate issues in one place, with AI-assisted analysis in a later release.

## Planned V1 features

- Sign-in, sign-out, and account settings
- Monitor creation, editing, pausing, resuming, and deletion
- Secure manual and scheduled health checks
- Dashboard statistics, response-time and uptime charts, and filterable check history

## Planned stack

| Area | V1 technologies |
| --- | --- |
| Language | JavaScript with ES Modules |
| Client | React with ES Modules, Vite, Tailwind CSS v4, React Router DOM, Redux Toolkit, React Redux, React Hook Form, Axios |
| UI | Recharts, Lucide React, Sonner |
| Server | Node.js, Express.js, dotenv, Zod, Pino, express-rate-limit, native timers |
| Data | PostgreSQL, pg (node-postgres), raw parameterized SQL, node-pg-migrate |
| Authentication | Argon2id, jsonwebtoken, cookie-parser, and PostgreSQL-backed sessions |
| Testing | Vitest, Supertest, React Testing Library, jsdom |

Later versions plan to introduce Redis, BullMQ, Socket.IO, Docker, Docker Compose, Nginx, AWS, GitHub Actions, Prometheus, Grafana, OpenTelemetry, and an LLM API.

## Version roadmap

| Version | Focus |
| --- | --- |
| V1 | Uptime monitoring, authentication, monitor management, scheduling, dashboard, and analytics |
| V2 | Redis, queues, workers, retries, and reliable scheduling |
| V3 | Real-time monitoring, incidents, alerts, and public status pages |
| V4 | Docker, container networking, and Nginx |
| V5 | AWS deployment, networking, storage, and backups |
| V6 | CI/CD, GitHub integration, and deployment tracking |
| V7 | Infrastructure monitoring, logs, and metrics |
| V8 | AI-powered incident analysis and debugging |
| V9 | Scalability, distributed monitoring, load testing, and production hardening |

## Development status

WolfSense is in V1 development. The Express backend includes registration, database-backed sessions, email verification, password recovery, HTTP liveness, and PostgreSQL readiness. The React client integrates those authentication flows and opens a responsive workspace for verified accounts.

## Run the frontend

Use Node.js 24 LTS with npm. From the WolfSense project root, install from the client lockfile and start Vite.

```powershell
Set-Location client
npm ci
npm run dev
```

Open `http://localhost:5173`. Vite uses that port strictly and forwards the `/api` namespace with the full path, browser Origin, and response cookies to `http://localhost:5000`. Start the backend separately to use API endpoints. The home and Not Found pages can render with the API offline. In production, serve the frontend and `/api/v1` on the same HTTPS origin and route browser paths to the SPA entry point. The Vite proxy applies to development. [Vite proxy configuration](https://vite.dev/config/server-options#server-proxy)

From `client/`, use these commands to work on the application and verify a production build.

```powershell
npm install
npm run lint
npm test
npm run build
npm run preview
```

`npm install` installs dependencies and updates the lockfile when package requirements change. Use `npm ci` to reproduce the committed dependency tree. `npm test` runs Vitest once. The build writes `dist/`, and preview serves the static bundle on `http://localhost:4173`. Keep server secrets outside all frontend files and Vite-exposed environment variables, which browsers can read.

The client uses the official Vite React JavaScript template and its ESLint setup. React Router DOM handles navigation, Redux Toolkit and React Redux provide shared state, and Axios handles same-origin JSON requests. Tailwind CSS v4 uses the official Vite plugin and one CSS import. Lucide supplies the return-link icon. Vitest, jsdom, Testing Library, and user-event cover the app, keyboard navigation, and API utilities without a backend. [Tailwind CSS Vite setup](https://tailwindcss.com/docs/installation/using-vite)

Task 11 passed a clean lockfile install, ESLint, the production build, 22 client tests, and 180 backend regression tests on Node.js 24 LTS. Browser checks covered the development home page, rendered Tailwind styles, and navigation from a directly loaded Not Found URL in production preview. On a temporary PostgreSQL 18.7 database, the real Express backend returned HTTP 200 from `/api/v1/health` and `/api/v1/ready` through Vite. The smoke test also checked request IDs, Origin validation, session cookies, and the safe error shown by the normalizer when the upstream API was offline.

### Theme and shared UI

Choose Light, Dark, or System on the Home page. A same-origin startup script applies the saved `wolfsense-theme` preference before React loads. System follows the operating system. ThemeProvider serves the client through Context, and the root Sonner toaster follows the resolved theme. Inter Variable is bundled with the client. See the [design system](docs/design-system.md) for the final palette, component APIs, accessibility rules, and notification usage.

Task 12 verified a clean install, lint, production build, 39 client tests, and 180 backend regression tests on Node.js 24 LTS. Browser checks at 1280px and 375px covered the three theme choices, persistence, startup before React, Home and Not Found navigation, keyboard focus, disabled states, and toast dismissal. Contrast checks passed for the measured normal-text and control-state pairings.

### Frontend authentication integration

| Browser route | Access and purpose |
| --- | --- |
| `/` | Public home with sign-in and sign-up links |
| `/signup`, `/login` | Account creation and sign-in forms |
| `/verify-email` | An authenticated, unverified account can request and confirm a code |
| `/forgot-password`, `/verify-reset-otp`, `/reset-password` | Public recovery pages for requesting a code, exchanging it, and setting a new password |
| `/dashboard` | Verified workspace with Overview, grouped navigation, account details, and sign-out |
| `/dashboard/*` | Protected module pages share the dashboard shell and have their own Not Found view |

Use the shared Axios instance with paths such as `api.get('/health')`. It uses the relative `/api/v1` base, credentials, a 20-second timeout, and the CSRF header on POST, PUT, PATCH, and DELETE. The error helper preserves safe backend messages, status, code, request ID, validation details, and `Retry-After` seconds. Connection failures, timeouts, cancellations, and unexpected errors are separate outcomes. Rejected requests still reject so the caller can decide how to present them.

The auth routes below use `/api/v1`. Public user data is `{ id, fullName, email, isEmailVerified }`.

| Request | Body or credential | Successful response |
| --- | --- | --- |
| `POST /auth/register` | JSON `fullName`, `email`, `password` | 201 with public user. The user signs in separately. |
| `POST /auth/login` | JSON `email`, `password` | 200 with public user and access and refresh cookies. |
| `GET /auth/me` | Valid access cookie | 200 with the current public user. |
| `POST /auth/refresh` | Refresh cookie, empty body | 200 with public user and replacement cookies. |
| `POST /auth/logout` | Refresh or valid access cookie, empty body | 200 and both authentication cookies cleared. |
| `POST /auth/send-verification-otp` | Valid access cookie, empty body or `{}` | 200 with `expiresIn` and `resendAfter` on send, or `alreadyVerified: true`. |
| `POST /auth/verify-email` | Valid access cookie and JSON `otp` | 200 with the public user marked verified. |
| `POST /auth/forgot-password` | JSON `email` | Generic 202 for valid account-specific outcomes. |
| `POST /auth/verify-reset-otp` | JSON `email`, `otp` | 200 with `expiresIn` and the restricted reset cookie. |
| `POST /auth/reset-password` | Restricted reset cookie and JSON `newPassword` | 200, sessions revoked and cookies cleared. The user signs in separately. |

The browser manages the HttpOnly access, refresh, and recovery cookies. Forms use React Hook Form and Zod and keep passwords and codes in local form state. Redux holds only the session status and confirmed public user. Bootstrap starts with `unknown` and checks `/auth/me`. Confirmed rejection sends users to sign-in. Connectivity and server failures display a retry state on protected pages. [Authentication API responses](#authentication-sessions)

An origin-wide Web Lock serializes refresh and other cookie-changing actions. Inside the lock, a tab checks `/auth/me` before refreshing a missing or expired access cookie. Opted-in protected GET requests can replay once if the same account is still active. A shared storage interlock contains one flag and no account or credential data. If a refresh response is ambiguous, the client rechecks `/auth/me` and leaves the flag in place until an explicit session change. Browsers without Web Locks or usable storage require sign-in after access expires. BroadcastChannel sends a change notification, and receiving tabs confirm their current account with the backend.

Signup and successful password reset return users to sign-in. Recovery exchanges the entered email and code for a scoped HttpOnly cookie. The reset page can reload while that cookie is valid. Its expiry hint is advisory and the server decides whether the cookie can be used. Local auth requires the six migrations, an access-token signing secret, and the trusted localhost origin. Email verification and recovery also need an OTP HMAC secret and SMTP settings. [Backend setup](#run-the-backend)

Task 13 added 33 client tests for the auth screens, route guards, public state, and session concurrency. Live checks used Vite, Express, and a disposable PostgreSQL database with all six migrations. API checks covered signup, verification, password recovery, reset revocation, and sign-out with fake mail. Two Chromium tabs recovered expired access with one refresh request and returned to sign-in after logout in one tab. Chromium also checked the sign-in form, session restoration on reload, light desktop and dark mobile rendering, and the retry state with Express offline. Live SMTP provider verification is pending.

### Application layouts and dashboard navigation

`MainLayout` gives Home and the public fallback a shared header and account links based on the confirmed session. Home introduces HTTP(S) monitoring, manual and scheduled checks, response-time analytics, and check history. It labels its illustrative monitoring data as a sample and links guests to signup and sign-in. Signed-in users get a workspace or email verification link. `AuthLayout` supplies the brand, theme switcher, and form width for authentication and session status screens. The existing verified-account guard wraps `DashboardLayout` and its index, module, and wildcard routes.

Overview, Monitors, and Settings are the primary V1 workspace destinations. Overview shows account-wide charts, and Monitor Details shows charts and history for one monitor. The legacy `/dashboard/analytics` URL redirects to Overview inside the verified-account guard. The sidebar groups future modules under a collapsed Planned modules disclosure. They share a Coming Soon page driven by `client/src/config/navigation.js`. The workspace uses a 248px sidebar at widths of 1024px and above. Collapse reduces it to a 64px icon rail. At narrower widths, the same navigation opens in a modal drawer. Escape, the close button, and following a link dismiss it and restore focus. The account menu links to [Settings](#account-settings) and uses the server-backed sign-out.

Authentication pages, Overview, and Coming Soon load on demand. The existing session bootstrap stays in the entry bundle, and the layout stays mounted while its child page loads. [Layout architecture](docs/architecture.md#application-layouts)

The production JavaScript entry fell from 525.85 kB to 414.33 kB after splitting routes, or from 167.30 kB to 134.51 kB gzipped. The eight page chunks are 0.88–1.95 kB each. The forms share a 120.68 kB lazy validation chunk and Overview and Coming Soon share a 0.57 kB badge chunk. The build completed without the previous Vite size warning.

Task 14 passed a clean client install, ESLint, 85 frontend tests, the production build, and 180 backend regression tests on Node.js 24. Chromium verification covered 1440px, 1024px, 768px, and 375px. It used the real Express API through Vite, a disposable PostgreSQL database, and fake mail to verify the test account. Checks included light and dark layouts, sidebar collapse, drawer keyboard focus and dismissal, direct nested URLs, session restoration on reload, long account details, and logout.

#### V1 UI refinement verification

Task 30 adds `client/tests/ui-refinement.live.js` for Chromium verification through Vite and Express. The fixture requires a freshly migrated loopback database named `wolfsense_ui_test`, `NODE_ENV=test`, `WOLFSENSE_UI_TEST_PORT` matching the database port, `MONITOR_EXECUTION_ENABLED=false`, `MONITOR_SCHEDULER_ENABLED=false`, and fake SMTP configuration. Set `WOLFSENSE_BROWSER_MODULE` to a local Playwright module entry and `WOLFSENSE_BROWSER_EXECUTABLE` to a local Chromium executable. Run `node client/tests/ui-refinement.live.js` from the repository root. Set `WOLFSENSE_UI_SCREENSHOTS` to a local directory to capture landing, sign-in, Overview, and Monitor Details at 375px and 1440px.

The suite covers seven widths from 320px through 1920px, System theme resolution and explicit theme changes, long monitor names and targets, keyboard focus and dialog dismissal, chart data tables, sampled control sizes and contrast, and reduced motion. A 720px viewport checks the reflow width of a 1440px window at 200%. Release prerequisites for real SMTP delivery, the production network boundary, and operational recovery remain tracked in the [security verification report](docs/security-verification.md).

On Node.js 24, the clean client install, ESLint, production build, 154 frontend tests, and 550 backend tests passed. Live suites covered responsive UI, Overview, Monitor Details, Check History, Settings, and the integrated two-account workflow. The production entry grew from 137.55 to 139.15 kB gzipped. Overview and Monitor Details still share one lazy 107.26 kB gzipped Recharts chunk.

## Set up PostgreSQL on Windows

Use an existing supported PostgreSQL installation. If you need to install it, use the latest PostgreSQL 18 minor release from the [Windows installers page](https://www.postgresql.org/download/windows/) and include PostgreSQL Server and Command Line Tools. Keep port `5432` for the examples below and use the installer’s prompt to set the local `postgres` administrator password. See the [PostgreSQL support schedule](https://www.postgresql.org/support/versioning/).

Open PowerShell and connect to the local server. Adjust the executable path for your installation:

```powershell
$psql = 'C:\Program Files\PostgreSQL\18\bin\psql.exe'
& $psql --version
& $psql -h localhost -p 5432 -U postgres -d postgres -W
```

At the `psql` prompt, create the dedicated non-superuser role and its development database. If either already exists, inspect it with `\du wolfsense_app` or `\l wolfsense` and reuse it if the role and ownership match. Enter the application password when `\password` prompts.

```sql
CREATE ROLE wolfsense_app LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE;
\password wolfsense_app
CREATE DATABASE wolfsense OWNER wolfsense_app;
\q
```

Verify the role can connect. Enter its application password at the prompt:

```powershell
& $psql -h localhost -p 5432 -U wolfsense_app -d wolfsense -W -c 'SELECT 1;'
```

## Run the backend

Use Node.js 24 or 26 LTS with npm. From the WolfSense project root in PowerShell, install dependencies and create the local environment file if you are setting up for the first time:

```powershell
Set-Location server
npm ci
if (-not (Test-Path .env)) { Copy-Item .env.example .env }
notepad .env
```

Set `DATABASE_URL` in `.env` using the following format. Replace `YOUR_PASSWORD` with the local role password. Percent-encode reserved characters in URL credentials, for example `@` as `%40` and `#` as `%23`. PowerShell's `[Uri]::EscapeDataString(...)` can encode a credential component. Keep the actual URL in the ignored `.env` file or the process environment.

```dotenv
DATABASE_URL=postgresql://wolfsense_app:YOUR_PASSWORD@localhost:5432/wolfsense
```

`NODE_ENV` accepts `development`, `test`, or `production`. `PORT` accepts integers from 1 to 65535. The defaults are `development` and `5000`. `LOG_LEVEL` defaults to `info` and accepts `trace`, `debug`, `info`, `warn`, `error`, `fatal`, or `silent`. Variables already set in the process environment take precedence.

The backend requires `ACCESS_TOKEN_SECRET`, a 32-byte cryptographically random secret encoded as 64 hexadecimal characters. For a local PowerShell session, generate it without printing it:

```powershell
$env:ACCESS_TOKEN_SECRET = node -e "process.stdout.write(require('node:crypto').randomBytes(32).toString('hex'))"
```

Use a stable secret in your ignored `.env` or deployment secret store if access tokens should survive a process restart. In production, set `AUTH_TRUSTED_ORIGINS` to a comma-separated list of exact HTTPS browser origins, without trailing slashes. In development, the default allows `localhost` and `127.0.0.1` on the API port and on port `5173`. Migrations use the existing database configuration and do not require the signing secret.

Apply pending migrations before starting the backend:

```powershell
npm run migrate:up
npm run dev
```

For production startup, set `NODE_ENV` to `production` and start the server without watch mode:

```powershell
$env:NODE_ENV = 'production'
npm start
```

To run the automated tests from `server/`, use the following command. The suite uses mocks for database operations and runs without a developer `.env` or a live PostgreSQL service.

```powershell
npm test
```

With the server running on the default port, check both endpoints from a second PowerShell terminal:

```powershell
Invoke-RestMethod http://localhost:5000/api/v1/health | ConvertTo-Json
Invoke-RestMethod http://localhost:5000/api/v1/ready | ConvertTo-Json
```

`GET /api/v1/health` reports HTTP liveness and responds with HTTP 200 and a fresh UTC timestamp:

```json
{
  "success": true,
  "message": "WolfSense API is healthy",
  "data": {
    "status": "UP",
    "timestamp": "2026-12-02T10:00:00.000Z"
  }
}
```

`GET /api/v1/ready` runs a bounded `SELECT 1;` through the pool. It returns HTTP 200 with `status` and `database` set to `UP` when the query succeeds, or HTTP 503 with both fields set to `DOWN` when the query fails. An unavailable database blocks startup. After startup, a database outage changes readiness while liveness continues to report HTTP availability.

## API errors and logging

Every request handled by Express receives a server-generated `X-Request-Id`. Centralized error responses include the same ID in the body, along with `success`, `message`, and `code`. Use the ID to find the request in the JSON logs.

```json
{
  "success": false,
  "message": "Route not found",
  "code": "ROUTE_NOT_FOUND",
  "requestId": "a5ec5cc0-11d2-4d71-b05f-70cedc77d159"
}
```

Malformed JSON returns HTTP 400 with `INVALID_JSON`, bodies above the 100 KB limit return HTTP 413 with `PAYLOAD_TOO_LARGE`, and unexpected exceptions return HTTP 500 with `INTERNAL_SERVER_ERROR`. The health and readiness response bodies keep their existing format.

Pino writes JSON logs to standard output. HTTP logs use `info` for successful responses, `warn` for client errors and ordinary disconnects, and `error` for server failures. Each completion record includes the request ID, method, declared route pattern when available, HTTP status if sent, and duration. Raw URLs, query strings, bodies, headers, and database errors are excluded. Redaction covers common credential fields if they are accidentally included in structured data.

Throw `ApiError` for expected failures with a stable code and a safe public message. Include validation details only when a client can act on them and they contain no secrets. Let unexpected failures reach the centralized handler. Express 5 also forwards rejected route promises.

## User registration

Apply the users migrations with `npm run migrate:up` from `server/`. Start the backend, then send a JSON request from PowerShell:

```powershell
Invoke-RestMethod -Method Post -Uri http://localhost:5000/api/v1/auth/register `
  -Headers @{ 'X-CSRF-Protection' = '1' } `
  -ContentType 'application/json' `
  -Body (@{ fullName = 'Example User'; email = 'user@example.com'; password = 'example-secure-password' } | ConvertTo-Json)
```

Success returns HTTP 201 and the public user fields:

```json
{
  "success": true,
  "message": "Account created successfully.",
  "data": {
    "user": {
      "id": "a5ec5cc0-11d2-4d71-b05f-70cedc77d159",
      "fullName": "Example User",
      "email": "user@example.com",
      "isEmailVerified": false
    }
  }
}
```

Names are trimmed and must contain 2–80 characters. Emails are trimmed and lowercased, then validated up to 254 characters. Passwords must contain 15–128 Unicode characters and are hashed as supplied, including spaces. Unexpected fields return HTTP 400 with `VALIDATION_ERROR`. Validation details identify fields without echoing submitted values or unexpected keys. A duplicate email returns HTTP 409 with `EMAIL_ALREADY_REGISTERED`, including when requests overlap. Errors follow the existing request ID and error response conventions.

Registration stores salted Argon2id hashes with 19 MiB of memory, two passes, and one lane. New accounts start with a null verification timestamp. Completion logs contain request metadata and omit submitted credentials. The duplicate-email response reveals that an email is registered.

Registration is limited to 120 requests per minute per process, 10 per 15 minutes per direct IPv4 peer or IPv6 /56 subnet, and 5 per 15 minutes per normalized email. A blocked request returns HTTP 429 with `RATE_LIMITED` and a `Retry-After` header. The app uses the socket address and ignores forwarded IP headers. Limits are stored in memory and reset on restart. Use shared rate-limit storage before horizontal scaling. Configure an explicit trusted-proxy policy before relying on client IPs behind a proxy.

## Authentication sessions

Run `npm run migrate:up` from `server/` before starting the API. The session migration creates `auth_sessions`. The history migration adds `auth_refresh_token_history` for consumed refresh digests and preserves existing accounts and sessions. The server also requires `ACCESS_TOKEN_SECRET`, a hex string generated from 32 random bytes. Follow the local setup above to set it in the ignored `.env`.

All endpoints below use the `/api/v1/auth` prefix and return `Cache-Control: no-store`. Each POST requires `X-CSRF-Protection: 1`.

| Method and path | Body or credential | Success |
| --- | --- | --- |
| `POST /register` | JSON with `fullName`, `email`, and `password` | 201 · Account created successfully. |
| `POST /login` | JSON with `email` and `password` | 200 · Login successful. Sets both cookies. |
| `GET /me` | Active access cookie | 200 · Account retrieved successfully. |
| `POST /refresh` | Current refresh cookie, empty body | 200 · Session refreshed successfully. Replaces both cookies. |
| `POST /logout` | Refresh or valid access cookie, empty body | 200 · Logout successful. Clears both cookies, including when there is no active session. |
| `POST /send-verification-otp` | Active access cookie, empty body or `{}` | 200 · SMTP accepted the message, or email is already verified. |
| `POST /verify-email` | Active access cookie and JSON `{"otp":"048719"}` | 200 · Public user with current verification status. |
| `POST /forgot-password` | JSON with `email` | 202 · Generic recovery response. |
| `POST /verify-reset-otp` | JSON with `email` and six-digit `otp` | 200 · Sets the restricted reset cookie and returns its remaining lifetime. |
| `POST /reset-password` | Reset cookie and JSON with `newPassword` | 200 · Replaces the password, revokes existing sessions, and clears cookies. |

Registration, login, current-user retrieval, and refresh return the same public user fields. Logout returns `{"success":true,"message":"Logout successful."}`. For example, get the current user after login in PowerShell.

```powershell
$authUrl = 'http://localhost:5000/api/v1/auth'
$csrf = @{ 'X-CSRF-Protection' = '1' }
Invoke-RestMethod -Method Post -Uri "$authUrl/login" -Headers $csrf `
  -ContentType 'application/json' -SessionVariable authSession `
  -Body (@{ email = 'user@example.com'; password = 'example-secure-password' } | ConvertTo-Json)
Invoke-RestMethod -Uri "$authUrl/me" -WebSession $authSession
Invoke-RestMethod -Method Post -Uri "$authUrl/refresh" -Headers $csrf -WebSession $authSession
Invoke-RestMethod -Method Post -Uri "$authUrl/logout" -Headers $csrf -WebSession $authSession
```

```json
{
  "success": true,
  "message": "Account retrieved successfully.",
  "data": {
    "user": {
      "id": "a5ec5cc0-11d2-4d71-b05f-70cedc77d159",
      "fullName": "Example User",
      "email": "user@example.com",
      "isEmailVerified": false
    }
  }
}
```

Login normalizes email the same way as registration and accepts passwords of 1–128 Unicode characters as supplied. An unknown email and a wrong password both return HTTP 401 with `INVALID_CREDENTIALS`. The dummy Argon2id check for unknown emails reduces timing differences. Unverified accounts can authenticate. Both cookies are host-only, HttpOnly, SameSite=Lax, and Secure in production.

| Cookie | Path | Lifetime | Purpose |
| --- | --- | --- | --- |
| `accessToken` | `/api/v1` | Up to 15 minutes, capped at session expiry | HS256 JWT with `sub`, `sid`, `iat`, `exp`, issuer `wolfsense`, and audience `wolfsense-api` |
| `refreshToken` | `/api/v1/auth` | Remaining time until the original seven-day expiry | Canonical base64url token from 32 random bytes. PostgreSQL stores its SHA-256 digest. |

`/me` verifies the JWT signature, claims, and expiry, then loads the current public account fields from PostgreSQL for a matching, unrevoked, unexpired session. HTTP 401 codes are `AUTH_REQUIRED`, `INVALID_ACCESS_TOKEN`, `ACCESS_TOKEN_EXPIRED`, and `SESSION_INVALID`.

`/refresh` works with an expired or absent access cookie. One PostgreSQL transaction locks the session, checks the digest against current state, records the consumed digest, and stores the replacement. Cookies are set after commit. If a consumed digest is presented, the server commits revocation of that session, clears both cookies, logs a sanitized event, and returns HTTP 401 with `REFRESH_TOKEN_REUSED`. Other refresh errors use `REFRESH_REQUIRED`, `INVALID_REFRESH_TOKEN`, or `SESSION_INVALID`. Strict single-use rotation means overlapping refresh requests, or retrying a refresh whose successful response was lost, can require a new login. Future frontend code must serialize refresh and coordinate across browser tabs where practical.

`/logout` revokes the session identified by the refresh credential, including one consumed by a concurrent rotation. If the refresh cookie cannot identify a session, logout can use a verified, unexpired access JWT instead. Other sessions stay active. A database revocation failure returns a safe HTTP 500 and leaves the cookies available for a retry. Authentication errors carry the server-generated request ID.

### CSRF and request limits

Deploy the browser and API on the same origin. The Vite development proxy forwards `/api/v1` to Express. Send `X-CSRF-Protection: 1` with every state-changing auth request, including from non-browser clients. A supplied `Origin` must exactly match `AUTH_TRUSTED_ORIGINS`. Literal `null` and any Fetch Metadata marked `cross-site` are rejected. These checks return HTTP 403 with `CSRF_HEADER_REQUIRED`, `UNTRUSTED_ORIGIN`, or `CROSS_SITE_REQUEST`. The header works through browser restrictions on cross-origin custom headers. It is public and supplies no authentication. Credentialed CORS is disabled.

| Action | Per process per minute | Per direct IP per 15 minutes | Per normalized email per 15 minutes |
| --- | ---: | ---: | ---: |
| Register | 120 | 10 | 5 |
| Login | 180 | 30 | 8 |
| Refresh | 300 | 60 | |
| Logout | 180 | 30 | |
| Send verification OTP | 120 | 20 | |
| Verify email | 180 | 60 | |
| Forgot password | 120 | 20 | 10 |
| Verify reset OTP | 180 | 60 | 20 |
| Reset password | 120 | 20 | |

Rate limits are independent by action. HTTP 429 includes `Retry-After` and the request ID. The limiters use the direct socket IPv4 or IPv6 /56 key and ignore forwarded addresses. The in-memory counters reset on restart and are local to each process. Proxy and multi-instance deployments need trusted-proxy policy and shared counters. Email-based limits can temporarily throttle a known account.

### Session verification

Task 08 passed all 104 automated tests on Node.js 24 LTS. The live suite on a disposable PostgreSQL 18.7 cluster verified migration apply, rollback and reapply, current-user retrieval, rotation and replay, actual row-lock contention, transaction rollback and retry, history constraints, expiration, and health/readiness. The live script is `server/tests/session-lifecycle.live.js`. Run it from `server/` with Node against a fresh migrated disposable database named `wolfsense_session_test` on `127.0.0.1`, with `NODE_ENV=test`, its `DATABASE_URL`, a test signing secret, and `WOLFSENSE_SESSION_TEST_PORT` set to its port.

## Email OTP verification

Run `npm run migrate:up` from `server/` to create `email_verification_challenges`. Apply it before starting the API version that uses it. Registration and login continue to work for unverified users.

Set the following values in the ignored local `.env` or production secret store. In development the app can run with SMTP unset. An unverified account requesting a code in that configuration receives `503 EMAIL_SERVICE_UNAVAILABLE`. Production requires the full configuration.

| Variable | Value |
| --- | --- |
| `SMTP_HOST`, `SMTP_PORT` | Provider hostname and TCP port, commonly 587 for STARTTLS or 465 for implicit TLS |
| `SMTP_SECURE` | `false` for mandatory STARTTLS or `true` for implicit TLS |
| `SMTP_USER`, `SMTP_PASS` | Provider authentication credentials |
| `SMTP_FROM` | Provider-authorized sender email address, such as `verification@example.com` |
| `OTP_HMAC_SECRET` | A separate random 32-byte key encoded as 64 hexadecimal characters |

Generate the OTP key independently of the access-token key.

```powershell
$env:OTP_HMAC_SECRET = node -e "process.stdout.write(require('node:crypto').randomBytes(32).toString('hex'))"
```

The Nodemailer transport starts on the first send and requires authenticated SMTP with TLS and certificate verification. DNS, connection, greeting, and socket waits are limited. A ten-second deadline aborts the SMTP operation. Application startup, health, readiness, and the session endpoints make no SMTP calls. Migrations use only the base database configuration. [Nodemailer SMTP transport](https://nodemailer.com/smtp)

### Request and verify a code

Send `X-CSRF-Protection: 1` and the active access cookie with both requests. Use the same cookie session from the login example above.

```powershell
Invoke-RestMethod -Method Post -Uri "$authUrl/send-verification-otp" -Headers $csrf -WebSession $authSession
Invoke-RestMethod -Method Post -Uri "$authUrl/verify-email" -Headers $csrf -WebSession $authSession `
  -ContentType 'application/json' -Body '{"otp":"048719"}'
```

The request route uses the current email from PostgreSQL. It rejects recipient fields. After SMTP accepts the email, it returns the following response. The code expires 600 seconds from challenge creation. SMTP acceptance does not confirm inbox delivery.

```json
{
  "success": true,
  "message": "Verification code sent.",
  "data": { "expiresIn": 600, "resendAfter": 60 }
}
```

Verification accepts exactly one six-digit string, including leading zeros. A successful response returns the same public user fields as `/me`, with `isEmailVerified: true` and message `Email verified successfully.`. Existing cookies remain usable. Already verified accounts receive `200` with `Email is already verified.`. The send route returns `data.alreadyVerified: true`, and the verify route returns the public user.

| Condition | Response |
| --- | --- |
| Invalid input or unavailable, expired, mismatched, or incorrect challenge | `400 VALIDATION_ERROR` or `400 OTP_INVALID` |
| Resend before 60 seconds | `429 OTP_RESEND_COOLDOWN` with `Retry-After` |
| Five send requests in the last 60 minutes | `429 OTP_SEND_LIMIT` with `Retry-After` |
| Fifth incorrect guess on one challenge | `429 OTP_ATTEMPTS_EXHAUSTED`. The challenge is invalidated. |
| Ten incorrect guesses across recent challenges on the account | `429 OTP_VERIFICATION_LIMIT` with `Retry-After` |
| SMTP unavailable or delivery fails | `503 EMAIL_SERVICE_UNAVAILABLE` or `503 EMAIL_DELIVERY_FAILED` |

Account limits persist across sessions and server restarts. The verification limit counts all failed attempts on a challenge for 60 minutes after its latest failure. Earlier attempts on that challenge can count for slightly longer. Requesting a new code invalidates the previous challenge, including an expired outstanding one. A failed send consumes quota and cooldown. It conditionally invalidates its own challenge if the challenge is still outstanding. A timeout can occur after a provider accepted the message, so a late email may contain an unusable code. If the database cannot record the invalidation, the API returns a safe `500` and the challenge can remain valid until expiry or replacement.

Future frontend code should respect `Retry-After`, preserve the OTP as a string, and handle delayed emails. Fetch `/me` to refresh display state after successful verification. Future protected business routes can use `requireAuth` followed by `requireVerifiedUser`, which returns `403 EMAIL_NOT_VERIFIED` to authenticated users with unverified email. Email verification establishes mailbox access.

### OTP testing

`npm test` runs with mocked SMTP and no running database. Task 09 passed all 144 tests on Node.js 24 LTS. A separate disposable PostgreSQL 18.7 cluster passed the live OTP concurrency, attempt, quota, rollback, and session checks with a controlled fake transport. Real provider delivery is pending.

Run `node tests/email-verification.live.js` from `server/` only against a fresh migrated disposable PostgreSQL database named `wolfsense_otp_test` on `127.0.0.1`. Set `NODE_ENV=test`, its `DATABASE_URL`, `WOLFSENSE_OTP_TEST_PORT` to its port, separate test signing and HMAC keys, and fake SMTP settings with `SMTP_HOST=smtp.example.test`. The script uses fake delivery even with those settings.

## Password recovery

Run `npm run migrate:up` from `server/` before starting the recovery API. The new migration creates `password_reset_challenges` and keeps existing accounts, sessions, and email-verification challenges. Recovery reuses the [SMTP settings and OTP key](#email-otp-verification). It has purpose-separated OTPs and account counters in its own table.

All three POST requests require `X-CSRF-Protection: 1` and support signed-out users. Use the same cookie session for OTP verification and password reset.

```powershell
$authUrl = 'http://localhost:5000/api/v1/auth'
$csrf = @{ 'X-CSRF-Protection' = '1' }
Invoke-RestMethod -Method Post -Uri "$authUrl/forgot-password" -Headers $csrf `
  -ContentType 'application/json' -SessionVariable recovery `
  -Body '{"email":"user@example.com"}'
Invoke-RestMethod -Method Post -Uri "$authUrl/verify-reset-otp" -Headers $csrf `
  -ContentType 'application/json' -WebSession $recovery `
  -Body '{"email":"user@example.com","otp":"048719"}'
Invoke-RestMethod -Method Post -Uri "$authUrl/reset-password" -Headers $csrf `
  -ContentType 'application/json' -WebSession $recovery `
  -Body '{"newPassword":"example-new-secure-password"}'
```

### Request or resend a code

`/forgot-password` normalizes the email and uses the saved address for eligible accounts, including unverified accounts. A valid request returns the same `202` for existing accounts, unknown accounts, account-specific cooldown or quota, and provider failure.

```json
{
  "success": true,
  "message": "If an account exists for this email, a password reset code will be sent."
}
```

Codes last 10 minutes. PostgreSQL enforces a 60-second resend cooldown, five sends in a rolling hour, five incorrect attempts per challenge, and ten incorrect attempts across recent challenges on the account. All failures for a challenge count for 60 minutes after that challenge's latest failure. Resending replaces the previous OTP and any unused reset credential. Failed deliveries count toward the quota and conditionally invalidate only their own outstanding challenge. SMTP timeouts can occur after provider acceptance. Account-specific mail and cleanup failures keep the same public response. Missing global SMTP or HMAC configuration returns `503 PASSWORD_RECOVERY_UNAVAILABLE` for valid forgot-password requests.

The generic response has a 250 ms floor and proceeds independently of lookup and mail delivery. At most eight recovery jobs run in the process. Saturation returns a generic `503` before account lookup, and limits can return `429` with `Retry-After`. Shared resource contention can still affect timing, and accepted mail can be lost if the process exits abruptly. [OWASP password recovery guidance](https://cheatsheetseries.owasp.org/cheatsheets/Forgot_Password_Cheat_Sheet.html)

### Verify and reset

`/verify-reset-otp` accepts six decimal digits as a string, including leading zeros. Unknown email, incorrect or expired code, reuse, and account-specific attempt exhaustion use the same `400 INVALID_RESET_OTP` response. A successful exchange stores the SHA-256 digest of a 32-byte opaque reset credential and returns `200` with `Code verified. You can now reset your password.` and `data.expiresIn` in whole seconds. It sets the host-only `passwordResetToken` cookie with `HttpOnly`, `SameSite=Lax`, `Secure` in production, and path `/api/v1/auth/reset-password`. Its lifetime is capped at the remaining server expiry of at most 10 minutes from verification.

`/reset-password` accepts `newPassword` under the registration password policy and preserves the exact string. An invalid or expired reset cookie returns `401 INVALID_RESET_CREDENTIAL`. Success consumes the reset credential, updates the Argon2id password hash, invalidates outstanding recovery and email verification challenges, and revokes all of the account's existing sessions in one transaction. The account's email verification status is preserved. The API clears the reset and authentication cookies and returns the following response after commit. A password-changed notice is sent on a best-effort basis.

```json
{
  "success": true,
  "message": "Password reset successfully. Sign in with your new password."
}
```

Login rechecks the verified password hash while holding the same user row lock before creating a session. A concurrent old-password login either finishes first and has its session revoked, or fails the locked hash check. A refresh that wins its session lock before revocation can return cookies for a session that the reset then revokes.

Future frontend calls should let the browser manage the reset cookie, preserve leading zeros and password whitespace, and send the CSRF header at each step. Handle reset-credential `401` by restarting recovery. After success, clear client authentication state and send the user to sign in. Keep the generic forgot-password response in the UI.

### Recovery testing

Task 10 passed 180 automated tests on Node.js 24 LTS. A disposable PostgreSQL 18.7 cluster with fake SMTP passed migration rollback and reapply, single-use OTP and reset credential checks, login/reset ordering, refresh/reset contention, and a forced revocation failure that rolled back the password update. The email-verification and session-lifecycle live suites also passed on the migrated schema. Real provider delivery remains pending.

Run `node tests/password-reset.live.js` from `server/` only against a fresh migrated disposable database named `wolfsense_reset_test` on `127.0.0.1`. Set `NODE_ENV=test`, its `DATABASE_URL`, `WOLFSENSE_RESET_TEST_PORT`, separate test signing and HMAC keys, and fake SMTP settings with `SMTP_HOST=smtp.example.test`. The script substitutes a fake mail transport.

## Account settings

Verified users can open `/dashboard/settings` from the sidebar or account menu. The page shows the verified email address, lets users update their name and change their password, and shares the header's local Light, Dark, and System preference.

Both writes require an active session and the existing CSRF header and origin policy. They return `Cache-Control: no-store` and use only the authenticated account identity. Continue using `GET /api/v1/auth/me` to read the public account.

| Endpoint | JSON body | HTTP 200 |
| --- | --- | --- |
| `PATCH /api/v1/auth/profile` | `{"fullName":"Updated Name"}` | `data.user` contains `id`, `fullName`, `email`, and `isEmailVerified`. |
| `POST /api/v1/auth/change-password` | `{"currentPassword":"…","newPassword":"…"}` | `{"success":true,"message":"Password changed successfully. Sign in with your new password."}` |

Names are trimmed and must contain 2–80 Unicode code points. Passwords preserve every character, and a new password must differ from the current password and contain 15–128 Unicode code points. Incorrect current passwords return `400 INVALID_CURRENT_PASSWORD`. Changing the name keeps sessions active. Changing the password invalidates outstanding reset and verification challenges, revokes all sessions, and clears the access, refresh, and password-reset cookies after commit. The notification uses the existing mail service after the response.

Profile writes have provisional process, direct-peer, and account limits of 120/minute, 30/15 minutes, and 20/15 minutes. Password changes use 60/minute, 15/15 minutes, and 5/15 minutes. Counters are process-local. The frontend requires Web Locks for account writes and confirms the account with the API under that lock. For a lost response, it reads the saved account or checks session validity before showing the result. It never automatically resends either write.

Task 28 passed 545 backend and 148 frontend automated tests on Node.js 24. The disposable PostgreSQL suites covered password-change races, commit rollback, reset credentials, prior access and refresh sessions, and the existing recovery and session flows. Chrome verified Settings at 1440, 1024, 768, and 375 pixels through Express and Vite, including cross-tab name updates and sign-out. Mail delivery used a fake transport.

## Database troubleshooting

- If startup reports invalid `DATABASE_URL`, check that the value includes a PostgreSQL protocol, host, and database name, and that special characters in credentials are encoded.
- If startup cannot verify PostgreSQL, use `Test-NetConnection localhost -Port 5432` to check the listener. Confirm the PostgreSQL service is running in Windows Services, and use the `psql` command above to verify credentials and the database name.
- If readiness returns 503 after startup, run the same `psql` check to confirm the database is reachable with the configured role.

## Database migrations

WolfSense uses node-pg-migrate and timestamped JavaScript ES modules in `server/migrations/`. From `server/` in PowerShell, create a migration with a name that describes its schema change:

```powershell
npm run migrate:create -- add-example-index
```

Creation works without a database connection. Fill in the generated `up` function to apply the change and the `down` function to reverse it where appropriate. Review both functions before running the migration.

For local development, configure `DATABASE_URL`, apply pending migrations explicitly, then start the backend:

```powershell
npm run migrate:up
npm run dev
```

Applied migrations are recorded in `public.pgmigrations`. Version 9.0.1 has no native status command. To check applied migrations in PowerShell, use the `$psql` executable path from the Windows setup section:

```powershell
& $psql -h localhost -p 5432 -U wolfsense_app -d wolfsense -W -c "SELECT to_regclass('public.pgmigrations');"
& $psql -h localhost -p 5432 -U wolfsense_app -d wolfsense -W -c "SELECT name, run_on FROM public.pgmigrations ORDER BY id;"
```

Run the history query once the first command confirms the table exists. An empty result from the first command means the history table has yet to be created. Compare the recorded names with the files in `server/migrations/` to identify pending migrations.

To roll back the latest applied migration, confirm the target database and review its `down` function first. Rollbacks can remove data. Back up affected data before running a destructive rollback.

```powershell
npm run migrate:down
```

Keep schema changes in small, descriptive migrations with appropriate constraints and indexes. Make later changes in new files after a migration has been applied to a shared environment. Keep credentials and sensitive data out of migration files. Run production migrations as a separate, controlled deployment step.

### Migration troubleshooting

- If the migration command rejects `DATABASE_URL`, check the ignored `.env` and any environment variable overrides. Use the `psql` connectivity check above to confirm the role can log in.
- For permission errors, check that the local application role owns the development database and can create objects in `public`.
- For lock or migration order errors, check for another running migration and compare the recorded history with the migration files before retrying. Keep order checks and locking enabled.

## Monitor database foundation

The seventh migration creates `public.monitors`. Each user can own multiple monitors. Deleting an owner cascades to that user's monitors.

| Column | PostgreSQL type | Constraint or default |
| --- | --- | --- |
| `id` | `uuid` | Primary key, defaults to `gen_random_uuid()` |
| `user_id` | `uuid` | Required, references `users.id` with `ON DELETE CASCADE` |
| `name` | `varchar(100)` | Required, 1–100 characters without leading or trailing whitespace |
| `target_url` | `text` | Required, 1–2048 characters, begins with `http://` or `https://` |
| `interval_seconds` | `integer` | Required, accepts 60, 300, 900, 1800, or 3600, defaults to 300 |
| `is_active` | `boolean` | Required, defaults to `true` |
| `created_at` | `timestamptz` | Required, defaults to `CURRENT_TIMESTAMP` |
| `updated_at` | `timestamptz` | Required, defaults to `CURRENT_TIMESTAMP`, maintained explicitly by future updates |

The owner-first index on `(user_id, created_at DESC, id DESC)` supports ordered pages and finds child rows during owner deletion. UUID order breaks creation-time ties. Monitor names and URLs can repeat within or across accounts. [PostgreSQL foreign keys and referencing indexes](https://www.postgresql.org/docs/18/ddl-constraints.html#DDL-CONSTRAINTS-FK)

V1 uses GET availability checks for public HTTP and HTTPS targets. Supported intervals are 1, 5, 15, 30, and 60 minutes, with 5 minutes as the default. Intervals express the desired frequency. `is_active` enables or pauses scheduling, and paused monitors must be excluded from scheduled checks. Recorded check results will determine availability.

Run `npm run migrate:up` from `server/` to apply pending migrations. The CLI uses the base database configuration and runs separately from server startup. When this migration is the latest applied change, `npm run migrate:down` deletes the monitor table, indexes, and monitor rows. The account and authentication schema retains its prior state.

Monitor APIs use the authenticated, verified account as the owner and enforce owner scoping. Unsafe methods use the existing CSRF protection. Per-user limits, URL parsing, and outbound destination controls are described in the [monitor architecture](docs/architecture.md#monitor-configuration).

To verify the migration lifecycle, run `node tests/monitors.live.js` from `server/` with `NODE_ENV=test`, an explicit `DATABASE_URL` for a fresh disposable database named `wolfsense_monitors_test` on `127.0.0.1`, and `WOLFSENSE_MONITORS_TEST_PORT` set to its port. The script checks database identity and emptiness before applying migrations. It creates and deletes test data and rolls back the monitor migration. The ordinary `npm test` suite runs independently of PostgreSQL.

Task 15 passed all 180 automated backend tests on Node.js 24. Disposable PostgreSQL 18.7 verified the seven migrations in order, monitor defaults and constraints, duplicate target URLs, deterministic owner-scoped pagination, cascade deletion, and rollback and reapplication with existing auth records preserved. The session lifecycle, email verification, and password reset live suites also passed against fresh databases with all seven migrations.

## Create a monitor

`POST /api/v1/monitors` requires a verified account, an active session cookie, and `X-CSRF-Protection: 1`. Browser requests use a trusted origin. Apply the migrations explicitly from `server/` with `npm run migrate:up` before using the endpoint.

```json
{
  "name": "Production API",
  "targetUrl": "https://api.example.com/health",
  "intervalSeconds": 300
}
```

Names are trimmed and accept 1–100 Unicode code points. The URL input and canonical URL each have a 2048-character limit. The request schema accepts only these three fields. Omit `intervalSeconds` for the 300-second default, or select 60, 300, 900, 1800, or 3600 seconds.

On success the API returns HTTP 201 with `Cache-Control: no-store`.

```json
{
  "success": true,
  "message": "Monitor created successfully.",
  "data": {
    "monitor": {
      "id": "19b86f63-3c69-4bf8-8d2f-29883d9d4ef4",
      "name": "Production API",
      "targetUrl": "https://api.example.com/health",
      "intervalSeconds": 300,
      "isActive": true,
      "createdAt": "2026-12-06T09:00:00.000Z",
      "updatedAt": "2026-12-06T09:00:00.000Z"
    }
  }
}
```

HTTP uses port 80 and HTTPS uses port 443. WHATWG parsing normalizes hostname casing, IDNs, IP literals, and explicit default ports. One terminal hostname dot is removed. The parser preserves path and query semantics and rejects fragments, embedded credentials, and ambiguous authority syntax. Keep credentials and tokens out of URLs and query strings. The service uses the canonical URL for storage. Domain admission requires usable public A or AAAA answers and checks every returned address. Unresolved domains can be retried once DNS is available. Creation saves configuration.

Each account can have 20 monitors, including paused monitors. This is the initial product quota and applies across server processes. The existing in-memory request limiters allow 120 attempts per minute per process, 30 attempts per 15 minutes per socket peer, and 20 attempts per 15 minutes per authenticated account. The limiter sends `Retry-After` on HTTP 429. Its counters reset on restart and apply within each process.

| Status | Error codes |
| --- | --- |
| 400 | `VALIDATION_ERROR`, `INVALID_MONITOR_URL`, `MONITOR_TARGET_NOT_ALLOWED` |
| 401 | Existing authentication errors, including `AUTH_REQUIRED` and `SESSION_INVALID` |
| 403 | `EMAIL_NOT_VERIFIED` and existing CSRF errors |
| 409 | `MONITOR_LIMIT_REACHED` |
| 413 | `PAYLOAD_TOO_LARGE` |
| 429 | `RATE_LIMITED` |
| 503 | `MONITOR_DNS_UNAVAILABLE` |
| 500 | `INTERNAL_SERVER_ERROR` |

Errors include a request ID. Monitor names, raw URLs, query values, and resolver diagnostics stay out of request logs. DNS admission and the ownership lock are described in the [monitor architecture](docs/architecture.md#monitor-creation).

Task 16 passed 271 automated backend tests on Node.js 24, including 91 new tests using mocked DNS and SQL. The live suite on disposable PostgreSQL 18.7 with fake DNS verified canonical storage, verified-account ownership, duplicate targets, paused records, independent quotas, and a last-slot race with one 201 and one 409. An injected commit failure rolled back the insert. The monitor migration and all three authentication live suites also passed on disposable databases.

For the live create suite, apply all nine migrations to a fresh disposable database named `wolfsense_monitor_api_test` on `127.0.0.1`. From `server/`, run `node tests/monitor-create.live.js` with that `DATABASE_URL`, `NODE_ENV=test`, `WOLFSENSE_MONITOR_API_TEST_PORT` set to its port, and a test-only `ACCESS_TOKEN_SECRET`. It creates test accounts and a test trigger on the disposable database. The suite supplies fake DNS results.

## List and view monitors

`GET /api/v1/monitors` lists the authenticated owner's monitors. `GET /api/v1/monitors/:monitorId` retrieves one monitor by UUID and owner. Both require an active session and verified email. The monitor namespace sends `Cache-Control: no-store`, including on errors from JSON parsing. GET requests use the session cookie without a CSRF header. Creation continues to require its existing CSRF checks.

| List query parameter | Values |
| --- | --- |
| `limit` | Integer from 1 to 20, defaults to 10 |
| `isActive` | Exact `true` for enabled or `false` for paused. Omit to include both |
| `cursor` | Opaque value from the prior response's `pagination.nextCursor` |

For example, call `GET /api/v1/monitors?limit=5&isActive=true`, then include the returned cursor with the same `isActive` filter on the next request. The response uses HTTP 200 with the following structure. Monitor objects have the same public fields as the create response.

```json
{
  "success": true,
  "message": "Monitors retrieved successfully.",
  "data": {
    "monitors": [],
    "pagination": { "limit": 5, "hasMore": false, "nextCursor": null }
  }
}
```

Detail success returns HTTP 200 with `data.monitor` and the message `Monitor retrieved successfully.` A UUID belonging to another account receives the same `404 MONITOR_NOT_FOUND` response as an unknown UUID. Unsupported or repeated list fields and malformed UUIDs return `400 VALIDATION_ERROR`. Invalid cursors and cursors from a different filter return `400 INVALID_MONITOR_CURSOR`. Authentication, verification, rate-limit, and database errors use the shared error format and request ID.

Pages sort newest first by `created_at DESC, id DESC` and use the existing owner-first index. Each request fetches one extra row to determine whether another page exists. The cursor is unsigned, versioned base64url JSON carrying the exact UTC creation timestamp with six fractional digits, the monitor UUID, and the active filter context. Public timestamps retain their existing millisecond format. The cursor represents a boundary in the current data. Inserts, deletes, and filter changes in stored records can affect later pages. The owner filter always comes from the session. [Pagination and authorization details](docs/architecture.md#monitor-reads)

List and detail share provisional limits of 600 requests per minute per process, 300 per 15 minutes per socket peer, and 180 per 15 minutes per authenticated account. The read counters are separate from creation and reset on process restart. The rate limiter returns `429 RATE_LIMITED` with `Retry-After`. Monitor reads retrieve saved configurations directly from PostgreSQL.

Task 17 passed all 325 automated backend tests on Node.js 24, including 54 new read tests. Disposable PostgreSQL 18.7 verified account isolation, enabled and paused filters, empty pages, tied timestamps, different microseconds in the same millisecond, and insertion between page requests. The monitor migration, monitor creation, and three live authentication suites also passed.

To reproduce the live read checks, apply all nine migrations to a fresh disposable database named `wolfsense_monitor_read_test` on `127.0.0.1`. From `server/`, run `node tests/monitor-read.live.js` with that `DATABASE_URL`, `NODE_ENV=test`, `WOLFSENSE_MONITOR_READ_TEST_PORT` set to its port, and a test-only `ACCESS_TOKEN_SECRET`.

## Edit, pause, resume, or delete a monitor

Use `PATCH /api/v1/monitors/:monitorId` with any nonempty combination of `name`, `targetUrl`, `intervalSeconds`, and `isActive`. For example, `{"name":"Production API V2","intervalSeconds":60}` edits two fields. A PATCH changes the supplied fields, refreshes `updatedAt`, and returns HTTP 200 with `data.monitor` and the message `Monitor updated successfully.`

Send `{"isActive":false}` to pause or `{"isActive":true}` to resume. Repeating a state request preserves the requested state and may advance `updatedAt`. Omitted fields retain their saved values. Pausing clears the automatic schedule, and resuming makes the monitor immediately eligible.

Send `DELETE /api/v1/monitors/:monitorId` without a body or with an empty JSON object for permanent deletion. HTTP 200 returns `{"success":true,"message":"Monitor deleted successfully."}`. Successful deletion frees one account quota slot and permanently deletes the monitor's check history. Paused monitors continue counting toward the quota.

Both routes require an active session, verified email, and `X-CSRF-Protection: 1` under the trusted-origin policy. Responses use `Cache-Control: no-store` and request IDs. Missing and other-account monitors share `404 MONITOR_NOT_FOUND`. Invalid bodies, IDs, and targets return 400. A temporary DNS failure returns `503 MONITOR_DNS_UNAVAILABLE`, and unexpected database failures return a safe 500. A replacement URL undergoes the existing canonicalization and DNS admission checks after ownership is confirmed. Other edits use the saved URL as-is.

PATCH and DELETE share provisional process-local limits of 180 requests per minute per process, 60 per 15 minutes per socket peer, and 40 per 15 minutes per account. A rate-limited response includes `429 RATE_LIMITED` and `Retry-After`. Concurrent changes to separate fields survive. The last successful write wins for edits to the same field. [Monitor mutation architecture](docs/architecture.md#monitor-mutations)

To reproduce live mutation verification, apply all nine migrations to a fresh disposable database named `wolfsense_monitor_mutation_test` on `127.0.0.1`. From `server/`, run `node tests/monitor-mutation.live.js` with its `DATABASE_URL`, `NODE_ENV=test`, `WOLFSENSE_MONITOR_MUTATION_TEST_PORT`, and a test-only `ACCESS_TOKEN_SECRET`. The suite supplies fake DNS results.

Task 18 passed all 355 automated backend tests on Node.js 24, including 30 mutation tests. On disposable PostgreSQL 18.7, concurrent edits to separate fields both persisted, deletion during DNS prevented the pending PATCH from updating the row, and one replacement creation succeeded after quota release. Monitor migration, creation, listing, and all three authentication live suites passed.

## Monitor management UI

Verified users can list and create configurations at `/dashboard/monitors` and view a saved record at `/dashboard/monitors/:monitorId`. Both pages support editing, pause, resume, and permanent deletion using the existing API. The forms share the monitor field rules. The edit form sends changed fields, so an unchanged target skips URL admission. Active and Paused describe saved configuration. Availability history will use a future read API.

The list uses the API's opaque cursor, keeps previous cursors in memory, and clears that history when the filter changes. Confirmed writes reload saved data. If a write response is lost or uncertain, the UI blocks further writes in that view until the user refreshes saved state. Mutation requests are never replayed automatically.

Monitor requests require Web Locks. The app confirms the expected account under the same origin-wide lock used for login, refresh, and logout before dispatching. The lock coordinates tabs using this client. The API still enforces owner access. Browsers without Web Locks show an unavailable state for monitor management. [Frontend monitor architecture](docs/architecture.md#frontend-monitor-management)

Live Chromium verification used Express through Vite, seven migrations on disposable PostgreSQL, controlled fake DNS, and fake mail. It covered creation, saved details, edits, pause and resume, deletion confirmation, cursor navigation, account switching, foreign monitor rejection, quota errors, backend downtime, and light and dark layouts at 1440px, 1024px, 768px, and 375px. Target URLs were displayed as text throughout.

The production entry is 415.32 kB minified and 134.91 kB gzipped. The Monitors and Monitor Details route chunks are 3.30 kB and 2.49 kB minified. The monitor pages share an 8.07 kB chunk and the existing frontend validation stack. The build completed without a chunk-size warning.

Task 19 passed a clean frontend install, lint, the production build, 100 frontend tests, and 355 backend regression tests on Node.js 24.

## Secure HTTP health-check engine

`checkMonitorTarget(targetUrl, { signal })` is an internal server operation for one availability check. It reparses the URL, validates fresh DNS answers or the literal IP, and makes a single native HTTP or HTTPS GET to the first approved IPv4 answer, or the first approved IPv6 answer when IPv4 is absent. The request preserves the target authority, path, and query. HTTPS verifies the chain and original name or IP. Configure the final intended endpoint because a redirect is an unsuccessful check.

| Limit | Policy |
| --- | --- |
| DNS resolution | 3 seconds and 16 concurrent domain resolutions per process, shared with URL admission |
| TCP connection and TLS handshake | 5 seconds combined |
| Entire check through final headers | 10 seconds, including DNS |
| Response headers | 16 KiB |
| Active checks | 10 per process, with immediate `ENGINE_BUSY` on overflow |

The result contains `outcome`, `statusCode`, `responseTimeMs`, `durationMs`, `failureCode`, and UTC `checkedAt`. Only a final 2xx response is `UP`. Target failures are `DOWN`. Policy, cancellation, overload, and recognizable local infrastructure failures are `UNKNOWN`. Future manual and scheduled callers share the same capacity. The engine is independent of monitor CRUD, startup, and PostgreSQL. [Execution flow, failure codes, and production egress requirements](docs/architecture.md#secure-http-health-check-engine)

Run `npm test -- tests/health-check.test.js tests/health-check-transport.test.js` from `server/` to verify the engine with controlled DNS and loopback HTTP, TCP, and TLS fixtures. The HTTPS fixtures trust a test CA only inside the test process.

Task 20 verification covered 389 backend tests on Node.js 24, including 34 new engine and transport cases, and seven live monitor and authentication suites on disposable PostgreSQL. The 100 frontend regression tests passed on a retry-enabled rerun after a signup page timing failure. At that point, the development migration ledger showed two applied and five pending migrations.

## Monitor check-result storage

The eighth migration adds an internal target revision to monitors and creates `public.monitor_checks`. Apply it explicitly with `npm run migrate:up` from `server/`. Rolling back that migration permanently removes check history and the revision column while preserving monitor configurations and authentication data. Deleting a monitor or its owner cascades to its history.

A future caller can read an owner-scoped snapshot, generate one attempt UUID, execute a check outside any transaction, and pass the structured result to `recordMonitorCheck(snapshot, result, source, attemptId)`. During persistence, the service locks the current monitor, confirms the owner, target revision, URL, and active state, and stores the observation in that transaction. Canonical URL changes increment the revision. Name, interval, and pause or resume edits preserve it. History retains each observation's revision and exact PostgreSQL check-start timestamp.

Completed `UP`, `DOWN`, and eligible `UNKNOWN` observations can be stored. Busy and cancelled work is skipped. A duplicate attempt UUID cannot overwrite an observation. Manual execution uses this storage through the authenticated API below.

Run `node tests/monitor-check.live.js` from `server/` against a fresh, empty disposable PostgreSQL database named `wolfsense_monitor_check_test` on `127.0.0.1`. Set `NODE_ENV=test`, its `DATABASE_URL`, and `WOLFSENSE_MONITOR_CHECK_TEST_PORT` to its port. The suite checks database identity and emptiness before applying migrations and creates and deletes test data. [Schema, concurrency, indexes, and retention plan](docs/architecture.md#monitor-check-result-storage)

Task 21 passed 440 backend tests and 100 frontend tests on Node.js 24. A dedicated run also passed all 34 existing engine and controlled transport cases. Eight live suites on disposable PostgreSQL 18.7 verified migrations, revisions under contention, duplicates, cascades, and rollback and reapplication. The read-only development ledger shows two applied and six pending migrations.

## Manual health checks

Verified owners can run **Check Now** from an active monitor's details page when `MONITOR_EXECUTION_ENABLED=true`. The setting accepts the exact strings `true` and `false` and defaults to disabled in every environment. Configuration CRUD and stored-attempt reads stay available while execution is disabled. Use an explicitly enabled disposable environment for testing. Before enabling production execution, isolate egress, block internal and cloud metadata services and WolfSense-owned destinations, configure trusted DNS and traffic limits, and review the destination policy.

| Request | Successful response |
| --- | --- |
| `POST /api/v1/monitors/:monitorId/checks` with `{"attemptId":"f0cc9092-98c3-4c51-ae45-82a7bdcf4267"}` | HTTP 201 after commit. An existing matching manual attempt returns HTTP 200. |
| `GET /api/v1/monitors/:monitorId/checks/:attemptId` | HTTP 200 for a matching stored attempt. |

Use a fresh UUID generated before dispatch. Both routes require an active session, verified email, and ownership. The POST also requires `X-CSRF-Protection: 1` and the existing trusted-origin policy. Its JSON body accepts only `attemptId`. The server uses the saved target and returns `data.check` with the attempt ID, monitor ID, source, outcome, HTTP status, response time, duration, failure code, check timestamp, and `isHistorical`. A target's HTTP 500 can be a successfully stored `DOWN` observation. Check responses use `Cache-Control: no-store`.

A completed execution starts a 60-second monitor cooldown. A cooldown response is HTTP 429 with `MONITOR_CHECK_COOLDOWN` and `Retry-After`. There is one in-flight check per monitor and account and a maximum of five per process. Manual requests also have independent limits of 30 per minute process-wide and 20 per direct socket peer and 10 per verified account per 15 minutes.

If the POST times out or reports a persistence failure, use **Check result** to look up the original attempt UUID. HTTP 404 means the outcome is still unconfirmed. The UI keeps the ID in memory for the current interaction and issues the POST only on a deliberate action. The stable UUID protects saved rows from duplication, and in-flight coordination is process-local. [Execution, errors, cancellation, and reconciliation](docs/architecture.md#manual-health-check-execution)

For live verification, apply all nine migrations to a fresh disposable `wolfsense_manual_check_test` database on `127.0.0.1`. From `server/`, run `node tests/manual-check.live.js` with `NODE_ENV=test`, its `DATABASE_URL`, its port in `WOLFSENSE_MANUAL_CHECK_TEST_PORT`, a test signing secret, and `MONITOR_EXECUTION_ENABLED=true`. The script uses a deterministic engine fixture. Optional `WOLFSENSE_BROWSER_MODULE` and `WOLFSENSE_BROWSER_EXECUTABLE` paths enable the Vite and Chromium scenarios.

Task 22 passed 462 backend tests, 109 frontend tests without retries, the clean client install, ESLint, and the production build on Node.js 24. The dedicated HTTP and TLS regression run passed 34 tests. Nine live suites passed with disposable PostgreSQL 18.7, including manual execution and reconciliation through Express, and the Vite and Chromium scenarios passed at 1,440 px and 390 px. At that point the read-only development ledger showed two applied and six pending migrations.

## Automatic monitoring

The scheduler uses PostgreSQL to track when each monitor is next due. Apply migration nine explicitly before deploying this backend version. It adds the internal `monitors.next_check_at` column and the due-monitor and history-expiration indexes. Existing active monitors become eligible and paused monitors receive no schedule. A rollback removes the scheduling field and indexes and preserves configurations and check history remaining at rollback time.

Both `MONITOR_EXECUTION_ENABLED` and `MONITOR_SCHEDULER_ENABLED` must be explicitly `true` for automatic monitoring. Each defaults to `false` in every environment. The HTTP server starts the scheduler after listening, and a schema check and initial retention batch precede the first dispatch. With the scheduler flag off, the execution flag can still enable manual checks.

Every five seconds, a native timer polls for up to 20 oldest-due active monitors with verified owners. The scheduler reserves at most five at a time, sharing a per-monitor guard with manual checks. Each reservation advances the next due time using the current database interval before the secure check begins. Paused monitors are excluded, restarts preserve due times, and downtime does not cause a burst of missed checks. Configured intervals are desired frequencies and can slip under load.

One maintenance lifecycle runs whenever monitoring execution is enabled. Manual-only mode uses a maintenance timer, and automatic mode runs the same bounded cleanup from its scheduler poll. A batch removes up to 1,000 observations older than 30 days, using PostgreSQL time, roughly once a minute. New observations pause until the first batch succeeds and after a maintenance failure. Existing manual attempts can still be reconciled while execution is paused, but an attempt can return 404 after eventual cleanup.

Deploy V1 with **one monitoring application process**. Production refuses to start with execution enabled unless `MONITOR_PRODUCTION_EGRESS_CONFIRMED=true`. Set it only after independently verifying isolated egress, internal and cloud metadata blocking, WolfSense-owned destinations, trusted DNS, and traffic controls. [Security verification and deployment gates](docs/security-verification.md)

Run `node tests/monitor-scheduler.live.js` from `server/` with `NODE_ENV=test`, both monitoring flags enabled, a test signing secret, and a dedicated empty database named `wolfsense_monitor_scheduler_test` on `127.0.0.1`. Supply its `DATABASE_URL` and set `WOLFSENSE_SCHEDULER_TEST_PORT` to its explicit port. The suite applies all nine migrations, uses fake engine outcomes, and starts and stops isolated server processes.

Task 23 passed 478 backend tests and 109 frontend tests without retries on Node.js 24. The dedicated engine and controlled HTTP/TLS run passed 34 tests. Ten disposable PostgreSQL 18.7 suites passed, including scheduler restart, shutdown, bounded retention, and rollback and reapplication. The read-only development ledger showed two applied and seven pending migrations.

## Monitoring statistics APIs

`GET /api/v1/monitors/stats?range=7d` returns the dashboard summary, an owned `monitors` collection, and a gap-filled `series`. `GET /api/v1/monitors/:monitorId/stats?range=30d` returns a single `monitor`, its summary, and its series. Both return HTTP 200 with `{ success, message, data }`. A missing or foreign monitor returns the same `404 MONITOR_NOT_FOUND`.

Both reads require an active authenticated session and verified email and return `Cache-Control: no-store`. They remain available with both monitoring flags disabled. The only query parameter is `range`. Use `24h` (the default), `7d`, or `30d`.

| Response field | Meaning |
| --- | --- |
| `range`, `from`, `to`, `bucketInterval` | Rolling elapsed-time window from the database clock. `from` is inclusive and `to` is exclusive. Timestamps are UTC ISO strings. Buckets are UTC hours for `24h` and UTC days for the longer ranges. |
| `summary` | Counts for total, UP, DOWN, UNKNOWN, manual, and scheduled observations, plus uptime, average response time, and response sample count. The dashboard also reports active, paused, and the four observed availability counts. |
| `monitors` or `monitor` | The dashboard returns ID, name, configuration state, latest outcome and time, and the monitor's uptime, average response time, and observation count in the window. Monitor detail also returns the latest HTTP status, response time, and safe failure code. |
| `series` | Each bucket contains its UTC start, total, UP, DOWN, and UNKNOWN counts, uptime, average response time, and sample count. Edge buckets can be partial. Empty buckets have zero counts and null metrics. |

The latest retained observation uses the current target revision and can fall outside the selected range. Pending active monitors have no such observation. Paused monitors are counted separately, and their current-revision observations still contribute to window statistics.

Uptime is `UP / (UP + DOWN) × 100`, rounded to two decimal places at most. An account with two UP, one DOWN, and one UNKNOWN observation has `66.67` percent sample-based uptime. With zero conclusive observations, uptime is null. Average response time includes every measured HTTP response, including unsuccessful responses and legitimate zero-millisecond samples. It rounds to a whole millisecond and is null when there are no samples. Account metrics are calculated from the underlying samples.

Analytics uses its own request limits of 120 per minute process-wide, 60 per 15 minutes per direct peer, and 40 per 15 minutes per account. Limited responses include `Retry-After`. [Query design and retention limits](docs/architecture.md#monitoring-statistics)

For live verification, explicitly apply all nine migrations to a fresh disposable database named `wolfsense_monitor_stats_test` on `127.0.0.1`. From `server/`, run `node tests/monitor-stats.live.js` with `NODE_ENV=test`, its `DATABASE_URL`, the explicit port in `WOLFSENSE_STATS_TEST_PORT`, and a test signing secret. Keep both monitoring flags disabled. The suite measures the real read query with `EXPLAIN ANALYZE` on synthetic observations.

On disposable PostgreSQL 18.7, six local `EXPLAIN ANALYZE` runs per 30-day query measured 141.2–187.3 ms for 201,600 observations across 20 owned monitors, and 5.2–10.1 ms for one monitor with 10,080 observations. The fixture also held 20,160 bulk observations for another owner. These times measure PostgreSQL execution. The statistics suite and ten live regression suites passed, along with 500 backend, 109 frontend, and 34 dedicated engine and controlled HTTP/TLS tests on Node.js 24.

## Dashboard overview

The verified `/dashboard` route reads `GET /api/v1/monitors/stats` once per range change or manual refresh. Choose the last 24 hours, 7 days, or 30 days. The existing account Web Lock protects dispatch and the UI clears obsolete results on range or account changes. Refresh waits for the current read, and a rate-limit response disables requests until its advertised retry period ends.

Overview shows real monitor totals, sample-based uptime, average HTTP latency, and check counts. The availability bar reports each active monitor's latest retained observation independently of the selected range, with paused monitors counted separately. Monitor links open the existing details pages. The snapshot timestamp comes from the API.

Recharts renders separate response-time and uptime lines from the real UTC buckets. The charts preserve zero measurements and missing values, mark isolated observations, and leave gaps disconnected. Each chart has a keyboard-operable data table. The Overview route and the chart code both load on demand.

Task 25 used Recharts 3.11.3 and its React-matched `react-is` 19.3.1 peer. The production entry changed from 415.33 kB to 420.82 kB, or 134.93 kB to 137.05 kB gzipped. The Overview route changed from 1.33 kB to 9.09 kB, or 0.66 kB to 3.12 kB gzipped. The separate chart chunk is 386.93 kB, or 107.28 kB gzipped.

### Monitor details and performance

Open a monitor to see its saved configuration, latest retained observation for the current target, and performance across the last 24 hours, 7 days, or 30 days. The page reads `GET /api/v1/monitors/:monitorId/stats?range=24h` by default. The latest observation can predate the selected window and remains visible for paused monitors. Pending means that the current target has no retained observation. Uptime uses conclusive checks in the selected window, and the response-time average includes HTTP responses, including genuine zero-millisecond measurements.

Range changes and Refresh statistics retrieve a new analytics snapshot. Check Now and successful attempt lookup refresh statistics after confirming the stored result. Saved edits, pause, resume, and mutation reconciliation refresh both configuration and statistics while preserving the selected range. Historical attempts keep their label. A statistics error leaves the confirmed manual result and valid configuration controls available. The overview and detail routes share one lazy chart bundle with UTC buckets, gaps, and accessible data tables.

Monitor configuration, statistics, and history are separate requests. Their owner-scoped responses include the current `targetRevision` observed by each query. The page hides a mismatched panel and offers a bounded refresh of the detail snapshots. A target can still change after all three reads.

Task 26 passed a clean client install, lint, production build, 131 frontend tests, and 500 backend tests on Node.js 24. The live details fixture used Chrome, the Vite proxy, the Express API, and all nine migrations on disposable PostgreSQL. It covered all ranges, charts and their data tables, account ownership, manual result persistence, and target changes in light and dark layouts from 375 to 1440 pixels. The application entry is 420.85 kB (137.05 kB gzipped), the lazy details route is 10.92 kB (3.45 kB gzipped), and the shared chart chunk is 386.94 kB (107.28 kB gzipped). The development migration ledger showed two applied and seven pending.

### Check history

Verified owners can fetch retained observations with `GET /api/v1/monitors/:monitorId/checks`. The endpoint shares the monitor read limits, sends `Cache-Control: no-store`, and works with execution and scheduling disabled. Missing and foreign monitors both return `404 MONITOR_NOT_FOUND`. An owned monitor with no matching rows returns an empty `checks` array.

| Query field | Values | Default |
| --- | --- | --- |
| `range` | `24h`, `7d`, `30d` | `24h` |
| `outcome` | `UP`, `DOWN`, `UNKNOWN` | All outcomes |
| `source` | `MANUAL`, `SCHEDULED` | Both sources |
| `revision` | `current`, `all` | `current` |
| `limit` | 1–50 | 20 |
| `cursor` | Opaque `nextCursor` from the previous page | First page |

The success envelope includes `checks`, `pagination` (`limit`, `hasMore`, `nextCursor`), and the effective `range`, `from`, and `to`. Checks include their UTC time, source, outcome, HTTP status, latency, duration, safe failure code, and `isHistorical`. History excludes observations older than 30 days even before cleanup. Each request has its own rolling `[from, to)` window and database snapshot, so inserts, target changes, expiration, and deletes can affect later pages.

Pages are ordered newest first by exact microsecond timestamp and check UUID. Keep the same monitor and filters when following a cursor. A target edit invalidates a current-target cursor with `409 STALE_HISTORY_CURSOR`. The history panel returns to page one with the filters intact. All-target reads mark older revisions as Previous target, even when a monitor switches back to a URL it used before.

Check History in Monitor Details has independent filters, Previous and Next controls, and responsive rows. Confirmed checks, successful attempt lookups, and confirmed configuration changes refresh the first history page while keeping the filters. History errors stay in the history panel, and its requests honor `Retry-After`. [Check history architecture](docs/architecture.md#monitor-check-history)

Task 27 passed 525 backend tests, 136 frontend tests, lint, and the production build on Node.js 24 after a clean client install. The isolated PostgreSQL 18.7 fixture verified traversal, filtering, revision changes, the retention window, and concurrent writes. With 10,080 observations on the profiled monitor and 30,240 across the three benchmark monitors, the latest local 30-day `EXPLAIN ANALYZE` measured 0.192 ms for a current-target page and 0.183 ms for an all-target page. The two queries used the existing current-target and history indexes respectively. Chrome verified the history panel at 1440, 1024, 768, and 375 pixels through Express and Vite.

The clean client install, lint, and build passed. The final runs passed 118 frontend tests and 500 backend tests. The real browser run passed through Vite and Express with disposable PostgreSQL at widths of 1440, 1024, 768, and 375 pixels, including light and dark layouts. The read-only development ledger showed two applied and seven pending migrations.

To verify in Chromium, migrate a fresh disposable `wolfsense_overview_test` database on `127.0.0.1`, then run `node client/tests/dashboard.live.js` from the repository root. Set `NODE_ENV=test`, `DATABASE_URL`, `WOLFSENSE_OVERVIEW_TEST_PORT`, a test signing secret, and both execution flags to false. Set `WOLFSENSE_BROWSER_MODULE` to the absolute Playwright module path and `WOLFSENSE_BROWSER_EXECUTABLE` to the installed Chromium executable. Set `WOLFSENSE_OVERVIEW_SCREENSHOTS` to an optional output directory. The test starts Vite, Express, and the browser locally using synthetic database observations.

## Documentation

- [V1 security and regression verification](docs/security-verification.md)

- [Roadmap](docs/roadmap.md)
- [Architecture](docs/architecture.md)
- [Design system](docs/design-system.md)
- [Progress tracker](docs/progress.md)
- [Engineering instructions](AGENTS.md)
