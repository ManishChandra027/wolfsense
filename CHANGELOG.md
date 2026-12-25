# Changelog

## 4.0.0 (release candidate)

- Added verified administrator promotion, protected usage and management screens, suspension, enforced monitor pauses and global application settings.
- Enforced configurable monitor quotas during concurrent creation and activation.
- Added automatic sign-in after registration, dashboard and recent-check refinements, and an access denied page.
- Requires PostgreSQL migrations 12–15. Follow the [V3 upgrade guide](docs/v4-upgrade.md) before deployment. Production verification and tagging are pending.

## 3.0.0

Containerized deployment for local demonstrations and a single EC2 host.

- Build a non-root Node API and a static React frontend served by Nginx. Compose starts PostgreSQL 18, runs migrations once per startup sequence and gates web traffic on API readiness.
- Terminate HTTPS and WSS at host Nginx. Preserve authenticated dashboard updates and restrict forwarded IP handling to the configured proxy chain.
- Separate production administration, migration and runtime permissions. Protect backend egress and keep monitoring and incident delivery off by default.
- Create private PostgreSQL dumps and rehearse restoration in a separate database. See the [deployment guide](docs/ec2.md) for updates and rollback.
- Upgrading from V2 requires no new application migrations. Use a fresh production volume for role initialization. Existing installations need a reviewed data and migration-ledger transfer before switching configurations.

[Live application](https://wolfsense.online/) · [Verification evidence](docs/deployment-readiness.md#v3-release-verification)

## 2.0.0

Controlled local release for monitoring incidents and recovery.

- Two consecutive failed scheduled checks open an incident. Recovery resolves it. Pausing or changing the target cancels it.
- Verified owners can filter incident history and opt in to best-effort downtime and recovery emails.
- Authenticated Socket.IO events refresh dashboard data through REST. Reconnection resynchronizes the view and minute polling covers disconnections.
- Upgrade both packages with `npm ci`, then run `npm run migrate:up` in `server/` to apply the two migrations after V1. Existing accounts start with alerts off.

Real-time updates require a single process. Production incident mail is disabled. Public monitoring requires separate egress controls. Production Nginx and WSS have not been verified.

## 1.0.0

First feature-complete code release for controlled local use.

- Accounts support registration, email verification, sign-in, password recovery, and profile and password changes.
- Verified accounts can manage monitors and run manual or scheduled HTTP(S) checks. Execution and scheduling default to off.
- The dashboard shows sample-based uptime, response times, and up to 30 days of filterable check history. Target revisions keep old URLs out of current statistics.
- The React client talks to one Express API backed by PostgreSQL. Database migrations run separately from the server.
- Passwords use Argon2id. The API checks live sessions and ownership, rotates refresh credentials, enforces CSRF protection, and validates outbound destinations again before execution.

### Verification

| Check | Result |
| --- | --- |
| Environment | Node.js 24.23.0, npm 11.6.2, PostgreSQL 18.7, and Chromium on Windows |
| Installation | Client and server lockfiles installed in an isolated checkout. The API started from a copy of the example configuration. Vite development forwarded API requests and preview served the static build. |
| Automated | 550 backend and 154 frontend tests passed. The dedicated 34-test HTTP/TLS run, frontend lint, and production build passed. |
| Live | 17 disposable PostgreSQL suites passed. They covered migrations, account and session flows, monitor operations, manual and scheduled checks, analytics, history, disabled execution, and the integrated two-account browser workflow. |
| Recovery | A PostgreSQL dump restored to a separate disposable database with all nine migration records and the seeded account, monitor, and observation. |
| Dependencies | npm reported zero known advisories in both packages, with and without development dependencies. |
| Build | Initial JavaScript 429.21 kB, or 139.15 kB gzipped. Shared lazy charts 386.96 kB, or 107.26 kB gzipped. CSS 31.72 kB, or 7.33 kB gzipped. |

The full verification used fake mail and controlled check outcomes. Browser tests sampled keyboard behavior and responsive layouts from 320px to 1920px. Screen-reader coverage, real SMTP delivery, production HTTPS and proxy behavior, independent outbound network verification, and operational recovery remain open. [Deployment checklist](docs/deployment-readiness.md)

The next engineering milestone is durable job delivery and retries while preserving per-monitor execution and target revision guarantees.
