# V1 integrated security and regression verification

## Baseline and scope

The audit started at `dd106f66df9345fb8b2c13a74feffd13504579cb` with a clean working tree. Baseline automated runs passed 545 backend and 148 frontend tests. Verification used Node.js 24.23.0, disposable PostgreSQL 18.7 on Windows, local Chromium through Vite and Express, fake SMTP, and deterministic monitor outcomes. The repository has nine migrations. A read-only development ledger check found two applied and seven pending.

The audit covered browser session coordination, JWT and cookie configuration, one-time credentials, owner-scoped API reads and mutations, database locks, monitoring destination checks, scheduler shutdown, frontend lifecycle, dependencies, and Git secret tracking. Regressions assert safe outcomes with synthetic state, fake mail, or isolated fixtures.

## Findings and disposition

| Severity | Finding and evidence | Fix and verification | Status |
| --- | --- | --- | --- |
| High | `sessionCoordinator.js`, `changeSession()`. The old sign-out flow could proceed after the server failed to confirm the expected account. | Remote sign-out requires Web Locks and confirmed access to the expected account. Unit checks cover absent, expired, and rejected access and unavailable Web Locks. | Confirmed and fixed |
| Medium | `password-reset.service.js`, `requestPasswordReset()`. The response previously waited on account-specific SMTP work. | A generic response with a common floor runs independently of lookup, issuance, and delivery. Eight in-process slots bound work, and shutdown drains admitted jobs. A controlled mail promise verifies the response completes while delivery is still pending. Shared load, saturation, and abrupt shutdown remain delivery or timing limitations. | Confirmed and mitigated |
| Medium | `account-settings.service.js`, `updateProfile()`. The previous update could wait for the user row after its middleware session check. | Recheck the initiating session under the user-then-session lock order before changing the name. The rejection test asserts no UPDATE and a rollback when authorization is lost. | Confirmed and fixed |
| Medium | `monitor-scheduler.service.js`, retention polling. Manual-only execution never ran physical retention. | One shared maintenance lifecycle, with a standalone timer only in manual-only mode. New dispatch and persistence pause after failure and recover after a successful cleanup. Existing attempt reconciliation stays available. Unit tests cover startup, failures, and recovery, and a live manual-only server checks cleanup and manual persistence. | Confirmed and fixed |
| Medium | `MonitorDetails.jsx` and owner-scoped detail APIs. A target-only change could leave separate responses associated with different revisions. | Configuration, statistics, and history identify the current revision in each response. The UI hides incompatible panels and offers one deliberate refresh. Unit tests cover same-name, same-state revision mismatches. Live suites verify revision increments and history filtering. | Confirmed and fixed |
| Low | `app.js` and `server.js`. The API lacked explicit frame, referrer, and MIME policies and used the stock inbound request deadlines. | Set a restrictive API-only CSP and defensive headers, with 15-second header and 30-second request timeout settings. HTTP assertions preserve JSON and request-ID behavior. | Confirmed and fixed |
| Low | `auth-pages.test.jsx` and `monitor-read.test.js`. Cold Vite transforms and serial socket setup could exhaust test assertion budgets during concurrent verification. | Preload the feature modules independently of UI assertions and use bounded batches for the same rate-limit request count. Route laziness remains covered by the layout suite. | Confirmed and fixed |
| Informational | JWT, OTP, refresh replay, and monitor ownership review. Existing controlled suites cover rejected sessions, single-use credentials, owner isolation, and persistence on both sides of multiple auth races. | Retained the existing controls and ran the isolated live database suite inventory and transport tests. Separate HTTP snapshots still cannot reveal an edit that happens after the snapshots were taken. | Verified in stated fixtures |

## Runtime and deployment boundaries

- **Production monitoring remains blocked pending network verification.** Run one monitoring process and use isolated outbound networking. Block internal, metadata, and WolfSense-owned services, including public-facing infrastructure where necessary. Use trusted DNS, outbound rate and bandwidth limits, and a reviewed destination policy. Monitored requests must have no route to application credentials. The production egress flag is an operator confirmation. It cannot test the network. [IANA address registries](https://www.iana.org/numbers/registries)
- **HTTPS and edge configuration remain unverified.** Terminate HTTPS at the intended edge and verify Secure cookies, HSTS on HTTPS, the React document’s CSP and frame policy, and connection limits. The restrictive API CSP protects API responses only and is separate from the frontend document policy. [OWASP HTTP headers guidance](https://cheatsheetseries.owasp.org/cheatsheets/HTTP_Headers_Cheat_Sheet.html) · [Node.js HTTP timeout reference](https://nodejs.org/docs/latest-v24.x/api/http.html)
- **Peer limits are provisional and process-local.** They key on the direct socket peer. Behind a proxy they can group end users under the proxy address. The eventual deployment needs trusted-edge header handling and per-client controls verified against its exact topology. [Express proxy guide](https://expressjs.com/en/guide/behind-proxies/)
- **Capacity and operational recovery remain unverified.** The application pool caps connections at 10 with a 5-second connection timeout and 4-second statement timeout. Argon2id uses 19 MiB per operation and the existing admission limits. Production pool contention and sustained credential-processing load were not benchmarked. Verify least-privilege runtime and migration roles, backup and restore, and operator alerts before release.
- **Authentication cleanup needs an explicit lifecycle policy.** Expired session, replay history, and OTP rows were reviewed. The application has no cleanup job for these records. A cleanup job must preserve replay evidence for every usable session and recent attempt history used by recovery quotas.
- **Real SMTP remains unverified.** Fake transport covered delivery success and failure, including delayed delivery. Production delivery and inbox behavior require a configured provider and authorized test recipient. [OWASP recovery guidance](https://cheatsheetseries.owasp.org/cheatsheets/Forgot_Password_Cheat_Sheet.html)

Both package lockfiles reported zero known advisories from npm, for the full dependency trees and with development dependencies omitted. The tracked-path and signature scan found the environment example and the intentional test TLS fixture. No credential values were printed. A targeted signature scan cannot rule out every historical secret.

## Security review verification

The [release notes](../CHANGELOG.md) list the final release checks. The figures below record the earlier security review and its fixtures.

- Clean `npm ci` succeeded for both packages. Backend tests increased from 545 to **550**, and frontend tests from 148 to **153**. Frontend lint and production build passed on Node.js 24.23.0. Baseline lint and build were also rerun from the original commit in a temporary checkout.
- The dedicated engine and local HTTP/TLS run passed **34 tests**. The production destination policy stayed enabled, and the live fixtures substituted the engine or used the existing local transport tests. Production network enforcement remains outside this evidence.
- **16 live suites** passed using isolated databases. They included migration apply, upgrade and rollback checks, authentication and recovery races, owner authorization, manual execution, scheduler restart and shutdown, retention, statistics, history, and account settings. The integrated browser ran the full journey from signup and email verification through both observation sources, history, profile and password changes, and cascade deletion. It used two accounts, cross-tab revocation, and light desktop and dark mobile views at 1440 and 375 pixels. The dedicated view suites also covered 1024 and 768 pixels.
- The application entry changed from **137.53 to 137.55 kB gzipped**. Monitor Details was **4.84 kB**, Settings **1.40 kB**, and the shared charts **107.24 kB** gzipped.

| Local PostgreSQL fixture | Measurement |
| --- | --- |
| 30-day dashboard at 20 monitors and 201,600 owned observations, plus 20,160 observations for a second account | 203.028–221.561 ms, PostgreSQL executor |
| 30-day statistics for one monitor with 10,080 observations | 9.044–9.691 ms, PostgreSQL executor |
| First and deep keyset pages for one monitor with 10,080 observations, with the deep boundary at row 6,001 | First-page current/all 0.255/0.384 ms. Deep current/all 0.422/0.390 ms. Both used the existing revision-specific or general history index. |
| Two concurrent reservation attempts against one due monitor | 49.95 ms combined local round trip |
| Cleanup with 1,002 expired rows, deleting the first 1,000-row batch | 2.27 ms local round trip |

The aggregate fixture exercised the 20-monitor quota with roughly 23% of the 864,000 observations possible at one-minute intervals over 30 days. These are local measurements without a production concurrency or load claim. Upgrading the application and browser bundle together keeps the detail API's required snapshot revision metadata consistent.
