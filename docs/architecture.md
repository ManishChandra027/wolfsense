# WolfSense architecture

## Administrator dashboard

The existing verified guard and AdminLayout protect `/admin` and `/admin/users`. The API rechecks the administrator role on every request. The dashboard aggregates accounts and monitors independently in one query. The user list applies validated search, status and cursor bounds before joining monitors. Its left join retains users with no monitors. Search treats percent and underscore literally.

The user screen confirms the selected email and desired suspension state, then calls the existing suspension endpoint through the account session coordinator. Success reloads statistics and the first page with the current filters. Administrator rows expose no actions.

## Account alert preferences

The verified Alerts page scopes requests to the current account and discards stale responses. A failed or interrupted save with an unknown outcome requires a fresh read before another edit. Saving never schedules email or replays history.

Only newly committed scheduled incident openings and recoveries enter the process-local delivery service. The global switch, production block and SMTP availability gate admission. Each of three concurrent slots rechecks the incident, monitor, verified owner and saved consent in one query immediately before sending. Opting out blocks future sends but cannot recall work that passed this check. Shutdown stops admission and drains within the existing deadline. There is no queue, retry or inbox guarantee.

## Dashboard live updates

The scheduler, check persistence and API share one process. Socket.IO attaches to the Express HTTP listener at `/api/v1/live/` using WebSocket only. The server checks the exact Origin allowlist, verifies the HTTP-only access cookie and loads a verified active session before assigning a private owner room. Client identity and room claims are ignored. The local server limits connections to 128 transports and eight live tabs per owner. Excess tabs retain REST access. Access expiry disconnects the socket. An account change or logout tears down the tab connection. Each update rechecks the connected sessions before sending, so revocation also stops delivery from other tabs.

Stored manual and scheduled checks (including committed incident transitions) and successful monitor mutations invalidate the owner's view via `monitor:updated` with only `{ "monitorId": "…" }`. Account suspension and reactivation use the same event with `monitorId: null` to refresh the session and monitor views. Suspended sockets remain authenticated and skip individual monitor events. Discarded attempts and failed commits produce no event. REST supplies all data. The verified dashboard layout owns one connection. Overview refreshes its summary and charts, details filter by ID, and first-page history and incidents keep their filters. Older cursor pages remain stable. Updates within 450 ms share a trailing read. Hidden tabs defer it until visible.

Transport reconnection uses Socket.IO backoff. Server disconnects and rejected sessions use the existing REST session coordinator before reconnecting. Reconnect triggers a read to cover missed changes. Delivery is best effort within one process. There is no replay or cross-process adapter. Shutdown closes sockets and the HTTP listener before ending the database pool.

## Application structure

WolfSense runs a React client and a single Express API. The Express process hosts authentication, monitor management, and the scheduler as separate modules. Keeping them in one process makes local setup straightforward and lets manual and scheduled checks share the same execution guard. PostgreSQL stores sessions and next-check times so restarting the application preserves them.

```mermaid
flowchart LR
    Router["routes/ and middleware/"] --> Controllers["controllers/"]
    Controllers --> Services["services/"]
    Services --> Repos["repositories/"]
    Repos --> DB[("PostgreSQL pool")]
    Services --> Engine["health-check.service.js"]
    Scheduler["monitor-scheduler.service.js"] --> Engine
    Scheduler --> Repos
    Engine --> Target["Approved HTTP(S) target"]
```

| Layer | Responsibility |
| --- | --- |
| Routes | Define methods and paths and attach validation, authentication, and other request middleware. |
| Controllers | Translate validated HTTP input into service calls and send responses with consistent status codes and shapes. |
| Services | Apply business rules and coordinate work across repositories and the monitoring engine. |
| Repositories | Execute raw parameterized SQL through a shared PostgreSQL connection pool and return data to services. |
| Monitoring engine | Enforce outbound request safety, execute checks with bounded time and resource use, and report outcomes independently of HTTP handlers and scheduling. |
| Scheduler | Determine when active monitors are due and invoke the check workflow. Manual checks use the same workflow. |
| Error handling and logging | Translate failures into safe API responses centrally and record structured operational events with Pino, excluding credentials and other sensitive data. |

Backend validation applies at the request boundary, and operations on monitors and their check history enforce owner scoping. The monitoring engine revalidates destinations at connection time. Stored timestamps use UTC.

## Database lifecycle

- `config/env.js` validates `DATABASE_URL`. `db/index.js` creates a single node-postgres pool on first use. Importing the Express application opens neither HTTP nor database connections.
- The pool allows up to 10 connections per process and closes idle clients after 30 seconds. Initial settings bound connection or pool acquisition to 5 seconds, client query execution to 5 seconds, and PostgreSQL statement execution to 4 seconds. A pool listener reports unexpected idle-client errors without logging connection details.
- Startup runs `SELECT 1;` before opening the HTTP listener. If startup fails, the process closes initialized resources and exits with a nonzero code.
- `/api/v1/health` reports HTTP liveness independently of PostgreSQL. `/api/v1/ready` uses the shared pool for a bounded `SELECT 1;` and reports HTTP 503 on failure. Individual readiness failures do not restart the process.
- SIGINT and SIGTERM share an idempotent shutdown path that stops new HTTP traffic, lets in-flight requests finish, and then ends the pool. A 10-second deadline covers both stages.

## Database schema changes

- Migrations are timestamped JavaScript ES modules in `server/migrations/`. Each file describes one schema change with `up` and, where appropriate, `down` operations.
- `server/migrate.config.mjs` reuses the validated database configuration. The node-pg-migrate CLI connects independently of the application pool and records applied migrations in `public.pgmigrations`.
- Migration execution keeps order checks, PostgreSQL advisory locking, and a shared transaction enabled. The history table lets a repeated `up` skip applied files. A successful `down` removes the corresponding history entry.
- Apply migrations explicitly after configuring the database and before starting a backend version that depends on the new schema. Startup and health checks leave the schema alone. [Migration inventory and rollback](database.md)

## HTTP error handling and logs

1. Request logging generates a UUID, sets the `X-Request-Id` header, and tracks completion or disconnects.
2. The JSON parser enforces the 100 KB request limit.
3. Versioned routes run. Express 5 forwards synchronous exceptions and rejected route promises.
4. Unmatched requests become a `ROUTE_NOT_FOUND` application error.
5. Centralized error handling translates trusted application errors, parser errors, and unexpected exceptions into safe JSON. If headers already went out, the terminal handler closes the interrupted response.

The request logger records one terminal event per request. The shared Pino logger adds the WolfSense context and uses the validated `LOG_LEVEL`. The request ID correlates logs with error responses. HTTP records use route patterns, leave the path field null before a route is matched, and omit request payloads and credential-bearing data. Lifecycle logs use explicit event fields and safe messages. Credential redaction backs up selective logging.

## User registration

The route checks CSRF protection and applies global and direct-peer rate limits, then validates the JSON body with reusable Zod middleware. A normalized-email limit runs after validation. The controller passes validated data to the service. The shared password utility hashes with Argon2id using 19 MiB of memory, two passes, and one lane. The users repository inserts the trimmed name, normalized email, and encoded password hash through the shared pool. It selects the UUID, name, email, and verification status for the controller's HTTP 201 response. Verification status is derived from the nullable timestamp.

PostgreSQL enforces the named `users_email_key` unique constraint. The service maps only that unique violation to HTTP 409, so concurrent attempts need no preliminary lookup. Other database failures use the centralized generic 500 response. The app logs only the registration request's usual metadata and error code.

The base users migration creates a UUID primary key with a generated default, a normalized unique email, a required password hash, and required `timestamptz` creation and update fields initialized by PostgreSQL. An additive migration adds required `full_name` and nullable `email_verified_at`. It backfills any accounts from the base migration with `Unknown User`, leaving them unverified. Both migrations run as an explicit deployment step. Rolling back the profile migration removes the two fields. Rolling back the base migration drops `users` and its data.

After registration succeeds, the signup form immediately invokes the existing sign-in flow with the submitted email and password. The guest guard redirects the authenticated user to email verification. If automatic sign-in fails, the login form receives only the email so the user can retry without creating another account.

The registration rate limiter uses the library's expiring in-memory stores and runs before hashing. The process-wide cap bounds how many new IP and email counters can be created during the keyed windows. The IP key comes from the socket, with IPv6 subnet grouping. Excess requests use the centralized HTTP 429 response and include `Retry-After`. A shared store is required before horizontal scaling. The process-wide cap can also throttle legitimate signups during bursts.

## Monitor configuration

`users` to `monitors` is one-to-many. The UUID foreign key requires an existing owner and cascades on owner deletion. The B-tree on `(user_id, created_at DESC, id DESC)` supports owner-scoped listing ordered by newest creation time, with `id` as a stable tie-breaker. PostgreSQL indexes the referenced primary key and leaves indexing the referencing column to the schema author. The owner prefix also supports finding monitors during a user deletion. [PostgreSQL foreign keys](https://www.postgresql.org/docs/18/ddl-constraints.html#DDL-CONSTRAINTS-FK) · [Indexes and ordering](https://www.postgresql.org/docs/18/indexes-ordering.html)

`monitors_name_trimmed_check` rejects empty names and whitespace at either edge. The `varchar(100)` type bounds the stored name. `monitors_target_url_length_check` bounds the stored URL to 1–2048 characters. `monitors_target_url_scheme_check` checks the HTTP or HTTPS prefix case-insensitively. `monitors_interval_seconds_check` accepts 60, 300, 900, 1800, and 3600 seconds. The default is 300. New monitors are active. The scheduler selects due active monitors, and statistics derive availability from check results. Updates set `updated_at` explicitly.

Names and target URLs can repeat per owner and across accounts. Distinct monitors can represent different configurations or purposes. Timed checks send GET requests to public HTTP and HTTPS targets. The interval is a desired frequency.

Monitor routes use `requireAuth` and `requireVerifiedUser`. Writes also use CSRF protection. User-facing SQL derives `user_id` from the authenticated session and scopes all monitor reads and writes by that ID.

### Monitor creation

The create route checks CSRF, process and socket-peer limits, the active session, verified email, and the authenticated-account limit. Strict validation accepts the name, target URL, and optional supported interval. The logger records the declared route and stable error code, with no request payload, target URL, or DNS diagnostics. The controller takes the owner from the authenticated session and returns explicit public fields. [Monitor API](api.md#monitoring)

The service checks the WHATWG-normalized URL and destination before opening a transaction. The IPv4 policy denies special-purpose, reserved, and multicast blocks. IPv6 uses the IANA global unicast allocations to regional registries, with special-purpose blocks excluded. That policy excludes mapped IPv4, transition addresses, and reserved space and needs review when IANA makes new allocations. [IANA IPv4 special-purpose registry](https://www.iana.org/assignments/iana-ipv4-special-registry/) · [IANA IPv6 special-purpose registry](https://www.iana.org/assignments/iana-ipv6-special-registry/) · [IPv6 global unicast allocations](https://www.iana.org/assignments/ipv6-unicast-address-assignments/)

The DNS resolver queries A and AAAA for the absolute canonical domain name, including address resolution through CNAMEs. It rejects mixed public and non-public results, empty results, and nonexistent domains. A transient failure in either family makes the check unavailable. The resolver uses a 1.5-second initial timeout and allows two tries per DNS server within a shared three-second cancellation deadline. Each process permits 16 concurrent domain resolutions, and a slot remains occupied until its queries settle. Literal IPs use the address policy directly. Creation performs DNS admission and persistence.

At READ COMMITTED, the service acquires `FOR NO KEY UPDATE` on the owner row and rechecks verified status. A separate statement takes a fresh snapshot to count the owner's enabled and paused monitors after the lock is granted. Below the configured account quota, the same client acquires transaction advisory lock (43003, 1) before counting active monitors in a fresh statement. Resume uses this same lock after checking the previous monitor state. Only operations that increase active usage take this lock. A concurrent pause or deletion can free space after the count, so a rejected request may succeed on retry. This application-level quota depends on each creation path taking the owner lock. Connections and row locks remain available during DNS. The request limiters are local to each process and reset on restart. The PostgreSQL quota persists across restarts and server processes.

### Monitor reads

The list and detail routes share read limiters and require an active session and verified email. The cache policy for the monitor namespace runs before the JSON parser. The request logger records the declared route, so monitor IDs and query values stay out of logs. List validation parses the Express query getter and stores the result separately on the request. Detail validates the UUID, then selects with both `id` and the authenticated `user_id`. One scoped query gives the same 404 for missing and inaccessible rows. Both operations read saved configuration from the pool without a transaction or target resolution. [Monitor API](api.md#monitoring)

List SQL always includes `user_id`. Fixed optional clauses apply the enabled-state filter and the keyset boundary `(created_at, id) < (cursor_timestamp, cursor_id)`. All values are bound parameters, including the row limit. The service requests `limit + 1` rows in descending timestamp and UUID order and encodes the last returned row when another page exists. The existing owner-first index matches this ordering. [PostgreSQL row comparisons](https://www.postgresql.org/docs/18/functions-comparisons.html#ROW-WISE-COMPARISON)

PostgreSQL formats the boundary timestamp in UTC with six fractional digits. This preserves microseconds for pagination and keeps the public timestamps consistent with creation. The cursor uses canonical, unpadded base64url JSON with `v`, `createdAt`, `id`, and `isActive` (`null` for an unfiltered query). The decoder allows up to 256 encoded characters and 160 decoded bytes, validates the schema, and checks the filter context. A caller can supply a different valid boundary, so ownership always comes from the current session. Pages use separate database reads, and writes can change the result set between requests. [PostgreSQL timestamp formatting](https://www.postgresql.org/docs/18/functions-formatting.html)

### Monitor mutations

Suspension, monitor creation and PATCH lock the owner before writing monitors. Suspension locks active monitors in ID order and applies the normal pause and incident cancellation logic within the same transaction. After commit the single backend process aborts those monitors' running checks. Persistence rechecks cancellation under the monitor lock, including after rapid reactivation and resume. Both scheduler selection and reservation exclude suspended accounts. Incident delivery checks the current owner flag before sending. Mail already handed to SMTP cannot be recalled. Reactivation only clears the account flag.

PATCH and DELETE use parameterized SQL scoped to the monitor UUID and the authenticated owner. PATCH constructs assignments from a fixed field-to-column map and sets `updated_at` in PostgreSQL. Concurrent writes to different fields preserve both changes. For the same field, the last successful write wins. A missing row returns the same 404 as an inaccessible row. [PostgreSQL read committed isolation](https://www.postgresql.org/docs/18/transaction-iso.html#XACT-READ-COMMITTED)

A URL change checks ownership before admission and repeats the scope when locking and updating the monitor. DNS runs outside a transaction and without a row lock. A failed check leaves the saved configuration intact. If deletion wins during admission, the locked lookup returns no row and the API returns 404. Pause and resume set an explicit desired state. DELETE removes the row permanently and frees quota capacity once committed.

The scheduler excludes paused monitors. Resuming makes the monitor immediately eligible. Check-result persistence rejects late results for missing or changed targets. Permanent monitor deletion cascades to its check history. [Monitor API](api.md#monitoring)

The migration runs through the existing locked, transactional CLI as a separate deployment step. Rolling back the seventh migration removes the monitor table, its indexes, and saved monitor data. [Monitor schema](database.md#tables-and-constraints)

## Secure HTTP health-check engine

`checkMonitorTarget` reserves one of ten process-local slots, applies a total deadline, and runs the shared URL parser. Literal IPs are classified directly. For names, the existing resolver queries the absolute DNS name for A and AAAA records and validates every answer against the public-address policy. Mixed, unusable, and empty answer sets never reach the transport. The engine chooses the first approved A record in resolver order, or the first approved AAAA record when there are no A records. Each execution performs fresh resolution and attempts a single address.

The transport rechecks the numeric address and family before opening a socket. Native `node:http` and `node:https` give direct control of address selection, headers, and socket disposal. The client has a fresh one-use agent, rejects any connection-time lookup, disables family fallback, and compares the connected address, family, and port to the approved peer. It bypasses the global agents and ambient proxies. GET sends the original HTTP authority as Host, including IPv6 brackets, the target path and query, a fixed User-Agent, and `Connection: close`. It forwards no WolfSense credentials. HTTPS verifies the certificate chain and the original DNS name or literal IP. SNI is sent for DNS names only. [Node.js HTTP client](https://nodejs.org/docs/latest-v24.x/api/http.html#httprequestoptions-callback) · [Node.js TLS identity verification](https://nodejs.org/api/tls.html#tlscheckserveridentityhostname-cert)

The DNS deadline is 3 seconds, with 16 pending domain resolutions shared with create and update admission. DNS cancellation retains its slot until the native queries settle. The 5-second connection deadline covers TCP and TLS. The 10-second total deadline includes DNS and final response headers, even when a peer keeps sending bytes. The transport destroys the response and socket after final headers and holds engine capacity until native close. A caller can cancel via `AbortSignal`. There is no waiting queue, retry, redirect following, pooling, or body collection. Configure the final endpoint. Future redirect support would need a fresh safety check on each destination. The parser caps response headers at 16,384 bytes, skips informational responses, and refuses protocol upgrades.

The engine returns only `outcome`, `statusCode`, `responseTimeMs`, `durationMs`, `failureCode`, and `checkedAt`. The attempt starts at a UTC ISO timestamp. Elapsed values are nonnegative integer milliseconds from a monotonic clock. Response time includes DNS and ends at accepted final headers. Duration ends when the outcome is determined. Status and response time are null when no final headers qualify. Results and engine logging exclude target and network diagnostics.

| Outcome | Result and failure codes |
| --- | --- |
| `UP` | Final 2xx. Failure code is null. |
| `DOWN` | `REDIRECT_NOT_FOLLOWED` for ordinary redirects. `HTTP_STATUS_ERROR` for other final non-2xx responses, including 304. `DNS_NOT_FOUND` for negative or empty DNS answers. `CONNECTION_FAILED`, `CONNECTION_TIMEOUT`, `TLS_ERROR`, `TIMEOUT`, `RESPONSE_HEADERS_TOO_LARGE`, or `INVALID_HTTP_RESPONSE` for target-facing failures. |
| `UNKNOWN` | `INVALID_TARGET`, `TARGET_NOT_ALLOWED`, `DNS_UNAVAILABLE`, `ENGINE_BUSY`, `CHECK_CANCELLED`, or `INTERNAL_CHECK_ERROR`. Recognizable local failures such as exhausted file descriptors are internal errors. |

Connection failures and timeouts can also result from intervening networks. These signals cannot reliably identify which system failed. The manual and scheduled callers share the engine's per-process limits and destination checks.

Production must also isolate outbound traffic, block internal services and cloud metadata, deny WolfSense-owned destinations, enforce egress traffic limits, configure trusted DNS resolvers, and review special-purpose address ranges as they change. Global allocation alone does not establish that a destination is authorized or reachable from the checker. [OWASP SSRF prevention guidance](https://cheatsheetseries.owasp.org/cheatsheets/Server_Side_Request_Forgery_Prevention_Cheat_Sheet.html)

## Monitor check-result storage

The additive migration gives existing and future `monitors` a positive, non-null integer `target_revision` beginning at 1. Partial PATCH increments the revision in SQL only when the stored canonical URL differs from the new one. PostgreSQL serializes updates of the same row, so two distinct URL changes produce two increments. Moving from A to B and back to A produces a new revision. The public monitor response continues to select its existing columns.

| `public.monitor_checks` column | Schema |
| --- | --- |
| `id` | UUID primary key with a generated default. Persistence supplies one stable attempt UUID. |
| `monitor_id`, `target_revision` | Required cascading monitor FK and positive integer revision. Historical observations retain the revision on which they ran. |
| `source`, `outcome` | Required `varchar(16)` and `varchar(8)`. Source is `MANUAL` or `SCHEDULED`. Outcome is `UP`, `DOWN`, or `UNKNOWN`. |
| `status_code`, `response_time_ms`, `duration_ms` | Nullable smallint and nullable integer for status and response time, with required nonnegative integer duration. Status and response time appear together, status is 200–599, and response time is between zero and duration. |
| `failure_code` | Nullable `varchar(64)`. Named SQL checks enforce the stable outcome-specific reasons. |
| `checked_at` | Required finite `timestamptz` from the check start. The repository returns UTC ISO text with microsecond precision. |

Named constraints require an HTTP 2xx status with no failure code for `UP`. HTTP `DOWN` requires the matching status or redirect code. Response-free `DOWN` accepts target failures such as `TLS_ERROR` and `TIMEOUT`. Response-free `UNKNOWN` accepts `INVALID_TARGET`, `TARGET_NOT_ALLOWED`, `DNS_UNAVAILABLE`, and `INTERNAL_CHECK_ERROR`. Runtime validation and SQL both enforce paired status and response time. The service skips `ENGINE_BUSY` and `CHECK_CANCELLED` before opening a transaction, and the database excludes them from observations.

The internal snapshot contains ID, owner ID, canonical URL, target revision, and active state. Its unlocked lookup scopes by owner and monitor. Once the result exists, `recordMonitorCheck(snapshot, result, source, attemptId, signal)` validates input and starts a short READ COMMITTED transaction. It locks the owner-scoped monitor with `FOR NO KEY UPDATE`, compares URL and revision, checks active state, and uses the same client to insert. It returns `stored` only after commit. An ordinary manual pause followed by resume before final persistence allows the observation when the URL and revision still match. Name and interval changes preserve eligibility.

If an edit wins the row lock, a pending observation for the old revision is discarded. If storage wins, the row remains part of the old revision's history after the edit. A deletion that wins makes the snapshot ineligible. A later deletion cascades through an earlier insert. Deleting an account cascades through its monitors to their observations. The monitor delete dialog warns about the permanent loss of history. Rollback of the eighth migration also permanently deletes check history and removes revisions while leaving monitor configurations and authentication data intact.

The primary key rejects repeat attempt UUIDs without replacing existing results. A missing or wrong-owner monitor returns `MONITOR_NOT_FOUND`. Other discard reasons are `TARGET_CHANGED`, `MONITOR_PAUSED`, `INVALID_RESULT`, and `DUPLICATE_ATTEMPT`. A failed or ambiguous commit returns the safe `MONITOR_CHECK_PERSISTENCE_FAILED` error. Callers should reconcile using the same attempt identity if needed. Automatically executing another network check would create a distinct observation.

The history index `(monitor_id, checked_at DESC, id DESC)` supports all-revision paging and latest-check queries with UUID tie-breaking. It also supports cascades by its monitor prefix. The current-target index `(monitor_id, target_revision, checked_at DESC, id DESC)` adds the revision prefix for current-target time-window queries without scanning older revisions. The separate history index preserves chronological ordering across revision boundaries. Future pagination must preserve microseconds. Future uptime is the sample-based `UP / (UP + DOWN) × 100` for the current revision, with `UNKNOWN` counted separately and availability reported as unavailable when the denominator is zero.

The raw retention window is 30 days when monitoring execution is enabled. At 60, 300, 900, 1,800, and 3,600 seconds, a continuously checked monitor can produce roughly 43,200, 8,640, 2,880, 1,440, and 720 scheduled rows per 30 days, respectively, plus manual observations. Twenty one-minute monitors can produce roughly 864,000 scheduled rows per account in that window.

## Manual health-check execution

The POST route applies CSRF, process and direct peer limits, active-session and verified-email checks, and the account limit before validating the monitor and attempt UUIDs. The service takes the saved target from the owner-scoped monitor snapshot. Reconciliation uses an owner, monitor, attempt, and manual-source join and exposes an `isHistorical` flag in place of internal revisions. A matching saved attempt can be returned even when the execution switch is off.

For new work, `MONITOR_EXECUTION_ENABLED` must be explicitly true. The service acquires process-local guards synchronously and holds them through engine execution and persistence. Provisional limits are one check per monitor, one per account, five manual checks per process, and ten concurrent checks in the shared engine. The manual requests have separate process, direct socket peer, and account limits. Cooldowns expire against a monotonic 60-second deadline, and the cooldown store is bounded and pruned on admission. The cooldown starts when a completed engine observation exits the persistence path, including a discarded or failed write. Engine-busy and cancelled network attempts do not consume the cooldown.

There is no database transaction or checked-out client during the network check. Result storage uses the original snapshot and attempt UUID. Only a committed eligible result yields HTTP 201. A matching saved UUID yields HTTP 200. During an overlapping request, the guard can return HTTP 409. The database primary key handles a race across processes, and a UUID conflict without a matching owner-scoped manual observation returns a generic conflict. Restart and multi-process operation can lose process-local coordination. This does not guarantee exactly-once network execution.

| Failure | Contract |
| --- | --- |
| Invalid input, session, email verification, or CSRF | Existing 400, 401, or 403 errors |
| Missing or unauthorized monitor or attempt | 404 `MONITOR_NOT_FOUND` for execution or `MONITOR_CHECK_NOT_FOUND` for attempt lookup |
| Paused, changed, already running, or conflicting attempt | 409 `MONITOR_PAUSED`, `MONITOR_TARGET_CHANGED`, `MONITOR_CHECK_IN_PROGRESS`, or `MONITOR_CHECK_CONFLICT` |
| Cooldown or HTTP request limit | 429 `MONITOR_CHECK_COOLDOWN` or `RATE_LIMITED`, with `Retry-After` |
| Disabled, unavailable engine capacity, or cancelled | 503 `MONITOR_EXECUTION_DISABLED`, `MONITOR_CHECK_BUSY`, or `MONITOR_CHECK_CANCELLED` |
| Unexpected persistence failure | 500 `MONITOR_CHECK_PERSISTENCE_FAILED` with a safe message. The client can look up the original attempt UUID. |

Client disconnection and shutdown abort outstanding network requests and prevent new persistence for cancelled network observations. Persistence already in progress can resolve safely. Shutdown latches admission closed and drains active manual work before closing PostgreSQL. The server's existing ten-second hard shutdown timer can still interrupt a slow database operation, so a disconnected client cannot infer that its result is absent or uncommitted.

Monitor Details uses its existing account Web Lock for dispatch and a 30-second Axios timeout on the POST. The lock stays held through acknowledgement or timeout and other tabs can experience contention. Pending checks disable conflicting UI actions. Cooldowns are rendered from a deadline and the server is authoritative. The UI displays only confirmed results, labels historic ones, and holds an uncertain UUID in component memory so the user can perform a read-only lookup. Absent rows are unconfirmed and may still commit. The browser performs no automatic POST replay or attempt polling. Reloading or closing the page loses that local reconciliation state.

Keep production execution disabled until egress is isolated, internal and metadata services and WolfSense-owned destinations are blocked, and trusted DNS, IP policy maintenance, and egress traffic controls are in place. [Manual-check API](api.md#manual-attempts)

## Automatic monitoring scheduler

The ninth migration adds nullable `monitors.next_check_at` with a database-time default. A named constraint requires a finite timestamp for active monitors and null for paused monitors. It initializes existing rows under the same rule. A partial index on `(next_check_at, id)` covers active monitors. The `(checked_at, id)` index on `monitor_checks` supports global expiration. Rollback drops the scheduling column, constraint, and both indexes, preserving remaining history and configuration. Reapplication gives active monitors a new initial due time.

The update repository computes schedules from the current database row and the PATCH's final values. Pausing always clears the schedule. A resume or changed canonical target on an active monitor makes it due immediately. Otherwise an actual interval change reschedules from database time plus the new interval. Unchanged relevant fields and name-only edits preserve the due time. Scheduler reservations leave `updated_at` and the target revision alone. Manual executions leave the schedule alone.

One native `setTimeout` loop waits about five seconds between polls. Its initial schema probe and retention pass run before dispatch. Each poll selects at most 20 due IDs, in ascending due-time and UUID order, from active monitors owned by verified users. The query excludes the bounded set of locally executing monitors. The loop acquires a shared guard and conditionally updates one due row, rechecking active state, time, and owner verification. The UPDATE uses the current interval, advances the durable schedule from reservation time, and returns a fresh snapshot. The database operation finishes before any network work.

The shared coordinator allows one execution per monitor, five scheduled executions, and five manual executions per process. The manual path retains one in-flight check per account, its request limits, and its cooldown. Guards cover persistence as well as network execution. The scheduler generates an internal attempt UUID and stores eligible observations as `SCHEDULED` through the revision-aware persistence service. Busy and cancelled results skip persistence. Failure events carry stable categories and exclude target and database diagnostics.

This is single-process, best-effort, start-to-start scheduling. A crash after reservation, saturated capacity, cancellation, or a storage failure can leave a missing observation. Restart uses the saved due times. An overdue monitor gets one reservation and moves forward from current time, without per-interval catch-up. Intervals can slip under load. Multiple monitoring application processes are outside the supported V2 deployment.

Retention uses the database clock and an indexed CTE to select up to 1,000 oldest rows older than 30 days, with UUID ties broken deterministically. `FOR UPDATE SKIP LOCKED` leaves rows under concurrent change for later passes. Manual-only mode owns one maintenance timer and automatic mode drives the same nonoverlapping cleanup from the scheduler. New dispatch and result persistence pause after a maintenance error until a successful batch. A write already underway can finish. Expiration is bounded and eventual, and manual result lookup can return 404 after a row expires.

The server starts scheduling after listening only when both safety flags are explicitly enabled. Schema changes run through the separate migration CLI. Shutdown clears the scheduler timer, closes both execution paths to new work, cancels active network checks, and waits for polling and already-started persistence before ending the pool. The existing ten-second hard stop still bounds shutdown. Production activation also requires isolated egress, blocks for internal and metadata services and WolfSense-owned infrastructure, trusted DNS, and traffic controls. [Local configuration and live tests](setup.md)

## Incident storage

An observation records one check result. An [incident](database.md#incident-history) tracks a confirmed outage across checks and survives observation expiry. Verified users can read incident history. Only the existing monitoring services change incident state.

### Incident reads

[`GET /api/v1/incidents`](api.md#incident-history) shares monitor read limits, session verification and the private no-store policy. The repository joins incidents to monitors scoped by the session owner. With a monitor filter, a left join preserves the owned monitor even when status or pagination excludes all incidents. The service removes the empty row. A missing or inaccessible monitor produces no row and returns the same 404.

One parameterized statement selects the public fields, current name and revision comparison. It orders by `(started_at DESC, id DESC)` and returns at most one extra row to detect another page. The versioned base64url cursor carries the last visible UTC timestamp at microsecond precision, UUID, status and monitor filters. It is a position in changing data. Ownership is checked independently on every page.

### Incident detection rules

- Only newly inserted scheduled checks for the active monitor's current target revision can trigger transitions. Manual, skipped, discarded and duplicate attempts have no effect.
- Two consecutive DOWN observations open one incident at the first failure's `checked_at`. The threshold is `monitorPolicy.incidents.consecutiveDown`. Further DOWN results leave the incident open.
- UP breaks a streak and resolves an open incident as `RECOVERED` at the recovery check's timestamp. UNKNOWN breaks a pending streak and leaves an open incident unchanged.
- A changed canonical URL cancels an open incident as `TARGET_CHANGED` and starts a new revision. Otherwise a pause cancels it as `MONITOR_PAUSED`. Cancellation uses database time, bounded below by the start and latest scheduled observation to account for clock skew. A new streak must start after closure. Deletion cascades to incidents.
- Resume alone does nothing to incident state. A single unconfirmed DOWN can carry across pause and resume if retained on the same revision. Renaming, interval edits and equivalent URLs preserve state.

After network work finishes, check persistence locks the monitor and inserts the observation. The incident service uses the same transaction client. Pause and URL edits acquire the same owner-scoped lock before comparing configuration and cancelling. Each operation commits or rolls back as a unit.

Detection reads recent retained scheduled results in timestamp order using the revision history index. It reads one extra result to detect ties. Only the newest result can trigger a transition. Ambiguous timestamps in a qualifying streak defer opening, and a tied recovery cannot resolve an incident. Late results remain in history without replaying transitions. Accurate clocks matter. Restart preserves retained streaks without a startup scan, and expired checks cannot contribute.

## Monitoring statistics

The dashboard and individual statistics routes use an independent process, socket-peer, and authenticated-account limiter. Each requires a verified session, takes ownership from that session, validates a fixed range, and uses the monitor namespace's private cache policy. The individual route shares the CRUD UUID validator and missing-monitor response.

Each response comes from one parameterized PostgreSQL statement. A common table expression scopes monitors by owner before joining observations by monitor ID and current target revision. The existing owner-first monitor index and the `(monitor_id, target_revision, checked_at DESC, id DESC)` index support those lookups. Grouping sets compute whole-window, per-monitor, and per-bucket aggregates from the same filtered observations. A bounded lateral lookup reads up to eight current-target checks in the dashboard window or the latest retained check for Monitor Details, ordered by check timestamp and UUID descending. All reads share one statement snapshot, so concurrent edits cannot put an older revision in the series and a newer revision in the summary.

The database clock establishes the half-open window `[from, to)`, with elapsed hours used for all supported ranges. The query aligns bucket starts to an explicit UTC origin using fixed intervals. Rolling windows of one hour, 24 hours, seven days and 30 days use one-minute, 15-minute, hourly and six-hour buckets respectively. The corresponding maximum counts are 61, 97, 169 and 121. The first and last buckets can be partial. Empty buckets have zero counts and null latency and uptime. Raw observations stay in PostgreSQL.

Only active monitors contribute to observed availability counts. An active monitor without a current-revision check in the selected dashboard range is pending. Monitor Details separately reports the latest retained observation across ranges. Paused monitors contribute historical current-revision observations to the aggregate while remaining a separate configuration count. Changing A to B and back to A creates a new revision and leaves the former measurements in history.

Availability uses the ratio of UP to conclusive checks, excluding UNKNOWN. It measures sampled availability and depends on check frequency. Latency averages all non-null response-time samples and uses whole milliseconds. Measurements for HTTP error responses and zero-millisecond responses count. With no eligible denominator or latency sample, the corresponding metric is null. Account metrics weight individual samples across all owned monitors and both sources. [Statistics response](api.md#statistics)

Raw-history aggregation uses the current quota, retention horizon, and query timeouts. In the local 30-day fixture, PostgreSQL used the current-target index in both plans, also used the expiration index in the dashboard plan, and ran mixed aggregation for the grouping sets. Across six runs per query, the database executor took 141.2–187.3 ms for 20 owned monitors with 201,600 observations, and 5.2–10.1 ms for one monitor with 10,080 observations. The fixture contained 20,160 additional bulk observations for another owner. Measure the plans again as histories grow.

Physical cleanup uses one shared 30-day retention lifecycle in manual-only and automatic modes. A database-time delete removes up to 1,000 rows per pass. The startup gate and cleanup failure gate pause new observations while lookups for committed attempts stay available. Shutdown drains the active cleanup before closing the pool.

## Login and session creation

The router checks the CSRF header, Origin, and Fetch Metadata, then applies process and socket-IP limits. Zod validates the login body and normalizes the email before the email limiter runs. The service loads the account's credential record, verifies with Argon2id, and uses a dummy hash when no account exists. Only verified credentials reach session creation.

The service verifies Argon2id before opening a transaction. It then locks the user row and checks that the current email and password hash still match the verified credentials. It signs a 15-minute HS256 access token with the user and session IDs and inserts the session on the same connection. The session stores the SHA-256 digest of an opaque refresh credential and its seven-day expiration. Cookies are emitted only after commit. A client that disconnects before receiving the cookies can leave an abandoned session record.

The controller returns the same public user fields as registration and derives verification from the account's timestamp. Host-only HttpOnly cookies use SameSite=Lax and Secure in production. The JWT contains only identity, expiration, session, and issuer/audience claims. Login completion logs contain only the existing route metadata and safe error codes.

## Authentication session lifecycle

`requireAuth` verifies the access cookie with the hex-decoded key, HS256, the expected issuer and audience, two UUIDs, and integer issue/expiry claims. It queries the current user through an unexpired, unrevoked session that matches both IDs. It attaches the user and IDs to the request. A valid JWT for a revoked session fails the next database-backed check. Requests that already passed authentication can still complete. `GET /api/v1/auth/me` returns the current public account fields and supports unverified accounts.

Refresh validates the canonical base64url credential before computing SHA-256. A checked-out connection starts a Read Committed transaction. One SQL snapshot looks up the immutable session ID through the current digest or history and locks the session row by ID. The digest and session state are checked while holding the lock. A changed digest is confirmed against history in a fresh statement inside the same transaction. The service signs replacements, inserts the consumed digest into history, and updates the current digest and timestamp. The update checks database time and excludes revoked sessions. A write failure, including a uniqueness conflict, rolls back the history insert. The transaction releases the pool client on success or failure and discards it if rollback fails. Cookies are sent only after acknowledged commit.

A recognized history digest revokes its session within the same transaction. The controller clears cookies, records a sanitized request-correlated security event, and rejects the replay after commit. A rotation and revocation can contend on the same session row, and either order leaves a revoked session unusable. A successful refresh response can arrive after revocation or logout. Subsequent requests with those cookies fail the session check. Replacement credentials share the same session ID and never extend the original seven-day expiry.

Logout uses the refresh lookup and lock when it can identify a session. History lets logout revoke the intended row even when a concurrent refresh has already consumed its cookie. Otherwise a verified access JWT can identify the row by session and user IDs. The update leaves the first revocation timestamp intact. A failed revocation returns a safe 500 with no cookie clearing so the client can retry.

The browser and API assume a same-origin deployment. The Vite proxy forwards API calls during development. Authentication and monitor writes require the shared CSRF middleware with `X-CSRF-Protection: 1`, exact trusted origins when supplied, and rejection of requests marked cross-site. Keep credentialed CORS disabled for this deployment. Independent in-memory process and direct-IP limits run before database work. [Authentication API and cookie contracts](api.md#authentication-and-account)

The additive history migration preserves existing sessions and requires only the base database configuration. Its rollback drops history and preserves users and sessions. Apply it explicitly before using the new API. Keep every consumed digest until the associated session expires. A future bounded cleanup job can delete small batches of expired sessions, ordered by expiry, so the foreign key cascades history removal. Add an expiry index when introducing cleanup and measure each batch to limit lock time.

Strict single-use rotation can force a new login after overlapping legitimate refreshes or a lost commit response. Clients should serialize refresh across concurrent requests and tabs. For PostgreSQL lock behavior behind this design, see [Read Committed isolation](https://www.postgresql.org/docs/18/transaction-iso.html#XACT-READ-COMMITTED).

## Email verification

The send and verify routes use the existing CSRF protection, action-specific process and socket-IP limits, and database-backed authentication. They load the current account under a user row lock. The service reads database time after acquiring the lock and uses it for the cooldown and account limits. The same lock orders resend and verification from different sessions or processes.

Issuance checks persisted recent sends, invalidates the prior outstanding challenge, and stores the replacement before sending mail. `crypto.randomInt()` generates six decimal digits with leading zeros preserved. PostgreSQL stores a hex HMAC-SHA256 digest with a separate key, bound to the purpose, user UUID, challenge UUID, and OTP using an encoded tuple. Verification compares fixed-length digest bytes in constant time. The issued email must still match the account email at verification time.

The mail service only receives a destination from the account query and a generated code. It uses a shared lazy Nodemailer transport with authenticated TLS and a bounded send deadline. SMTP starts after the transaction commits and releases its client. On failure, one conditional update can invalidate only the original, still-outstanding challenge. That update leaves a newer or already consumed challenge untouched. Persistent quotas include failed sends. SMTP can accept a message before the client times out, so the application cannot infer inbox delivery.

Verification locks the outstanding challenge after locking the user. An incorrect guess updates the challenge counter and must commit before the response. The fifth incorrect guess invalidates the row. The per-account limit sums attempts from challenges whose most recent failure is within 60 minutes, including invalidated challenges. On success, the same transaction consumes the OTP and updates `users.email_verified_at` and `updated_at`. The unique index prevents any other outstanding challenge at that point. Concurrent repeats return the already-verified result. Authentication derives verification state from PostgreSQL, so existing sessions see the update without new tokens. Future business routes should place `requireVerifiedUser` after `requireAuth`. Verification only establishes access to the registered mailbox.

The challenge migration leaves the users schema and existing accounts intact. Its rollback removes only the challenge table. A future cleanup job can delete small batches of expired or terminal challenges after both the issuance time and latest failed-attempt time fall outside their respective 60-minute windows. Apply database migrations as a separate step before startup. [Verification API](api.md#authentication-and-account)

## Password recovery

Recovery uses CSRF protection and separate process, direct-peer, and normalized email limits. A generic response uses a 250 ms floor and does not await account lookup, challenge persistence, or SMTP. Eight in-process slots bound background work, and shutdown waits for admitted jobs within the process shutdown deadline. Shared load can affect timing and an abrupt process exit can interrupt delivery. Durable account-wide quotas still bound OTP issuance and verification attempts. [OWASP password recovery guidance](https://cheatsheetseries.owasp.org/cheatsheets/Forgot_Password_Cheat_Sheet.html)

Issuance and OTP exchange share a `FOR NO KEY UPDATE` lock on the user row. They recheck the account email and use database time. Issuance replaces the outstanding challenge and commits before sending mail. A failed send can invalidate only its original outstanding challenge. OTPs use the existing HMAC key with the `password_reset` purpose and the challenge and user UUIDs. Exchange commits incorrect attempts or atomically marks the OTP verified and records the SHA-256 digest and expiry of an opaque 32-byte credential. The cookie is scoped to the password-reset endpoint and set after commit. Refresh and regular authentication use separate credentials.

Password reset checks credential eligibility before paying the Argon2id cost. After hashing, the transaction locks the user row, locks and rechecks the credential, updates the password, consumes the credential, invalidates outstanding challenges, and revokes the account's sessions. Email verification status remains the current value. Failure rolls back these writes together. After commit, the service attempts a password-changed notification and the controller clears all three cookies.

Login and reset both lock the user before writing sessions. Login that commits first creates a session that the reset subsequently revokes. Login that read the old hash before the reset and acquires the lock afterward fails the hash recheck. Refresh and logout lock individual session rows and leave the user row unlocked. Reset can therefore wait on an individual session lock without introducing a reverse session-to-user lock order. Session validation rejects revoked rows on subsequent requests. [PostgreSQL row locking](https://www.postgresql.org/docs/18/explicit-locking.html#LOCKING-ROWS)

The additive migration keeps prior auth tables and data in place. Rollback removes the recovery table and its pending credentials. A later bounded cleanup can remove expired, invalidated, or consumed challenges once no credential is usable and the issuance and most recent failure have aged beyond their quota windows. [Recovery API](api.md#authentication-and-account)

## Account settings

Profile updates lock the verified user and then the initiating session before the parameterized name update. The session is rechecked after waiting for those locks. The browser checks the returned user, updates Redux and the dashboard header, and broadcasts the session-change signal. Remote sign-out also requires a Web Lock and successful access-based account confirmation before the browser sends it.

The password-change service verifies the old Argon2id hash and computes the new hash before starting a transaction. It locks the user row first, using the same row lock as login and recovery. It then locks and rechecks the initiating session and compares the stored hash with the verified snapshot. Password replacement, recovery and email verification invalidation, and account-wide session revocation use the same transaction client. Login's hash recheck rejects a login that verified an old password while the change was in progress. Refresh and logout lock session rows and do not request a user-row lock. Cookie clearing and best-effort email delivery happen after commit.

Account writes run under the existing browser session Web Lock and confirm shared cookies before dispatch. Generation checks discard obsolete responses. A lost profile response is reconciled through `/auth/me`. An uncertain password response uses an access-only account check, retains a valid session if still present, and redirects to sign-in if the session ended. Neither mutation is replayed. Direct-peer, process, and authenticated-account limits are provisional and process-local.

## Frontend foundation

The independent `client/` npm package uses the Vite React JavaScript template and Tailwind CSS v4. `src/main.jsx` imports the global stylesheet and mounts React StrictMode, the Redux Provider, BrowserRouter, and session bootstrap. `App.jsx` composes the public and guarded routes through `AppRouter`.

| Directory | Responsibility |
| --- | --- |
| `src/app/` | Redux store and shared reducers |
| `src/features/auth/` | In-memory auth state, session bootstrap, and coordinated session changes |
| `src/lib/` | Same-origin Axios instance and UI-independent error normalization |
| `src/pages/`, `src/routes/` | Page components, declarative route definitions, and session guards |
| `src/layouts/`, `src/components/layout/` | Public, auth, and dashboard shells, shared brand, header, and navigation controls |
| `src/config/navigation.js` | Dashboard link groups, module availability, paths, and page titles |
| `src/components/common/` | Shared native controls, surfaces, indicators, and theme switcher |
| `src/components/auth/` | Shared form layout, fields, errors, and sign-out control |
| `src/services/`, `src/validations/` | Auth endpoint contracts, public response parsing, and form schemas |
| `src/context/`, `src/hooks/` | Theme context and accessible form submission, action, and cooldown behavior |
| `tests/` | Vitest setup and focused render, keyboard, store, API, and session concurrency checks |

The Axios client enforces the relative `/api/v1` prefix and cookie-based access. It applies the CSRF header to unsafe methods and preserves request rejections. Consumers can normalize Axios errors into safe public fields before handling them. Vite serves development on strict port 5173 and forwards the full API path to localhost port 5000. Production requires a same-origin API route and an SPA fallback for page routes. [Local setup](../README.md#getting-started)

The same-origin classic script in `public/theme-init.js` resolves theme before the application module loads. `ThemeProvider` reads the persisted preference, subscribes to `prefers-color-scheme` via `useSyncExternalStore`, and applies the resolved root theme before paint. Context drives the theme switcher and the one Sonner toaster. Redux continues to hold the shared authentication state. Keep the pre-mount script allowed by `script-src 'self'` when introducing CSP. Review Sonner's runtime styles when defining the final style policy. [Design system and component APIs](design-system.md)

### Frontend authentication

The auth service constructs the ten existing API requests, validates public user responses, and exposes safe errors without Axios request configuration or submitted form values. Forms validate with React Hook Form and Zod, map safe backend field errors to their controls, and guard duplicate submissions. Route guards use `unknown`, `authenticated`, `unauthenticated`, and `unavailable` session states. Access to the dashboard also requires the confirmed `isEmailVerified` field. These guards guide navigation. Express still enforces API authorization.

The session coordinator shares one restoration promise per tab and generation. The origin lock covers credential-changing actions, including the recovery-cookie exchange. It confirms `/auth/me` inside the lock before rotating and before replaying an opted-in protected GET. Stale responses from a previous account or operation cannot write new Redux state. Email verification writes confirm the account before submitting once. Login, recovery, and other auth API calls bypass the generic recovery interceptor.

Before sending a rotation request, the client writes a one-bit interlock to local storage. A conclusive response clears it. Following an ambiguous response or a closed tab, a later holder checks access and avoids rotating while the marker remains. An explicit successful session change clears the marker. Without a browser-provided origin lock and shared storage, the coordinator serializes explicit actions within the tab and requires sign-in when access expires. BroadcastChannel notifications contain only a change signal and cause a backend recheck. Tabs without it learn about changes when they restore or use the session.

[Authentication API](api.md#authentication-and-account)

### Application layouts

`AppRouter` uses nested React Router routes and outlets. The public branch renders `MainLayout` with Home or the global fallback. Auth pages share `AuthLayout` and put their headings and controls in `AuthFormShell`. Guest and unverified guards render any status cards inside that layout. The verified guard supplies the auth layout for status screens before it mounts the dashboard branch.

The dashboard index renders Overview. Monitors and Settings complete the primary navigation. Overview and Monitor Details own the account-wide and per-monitor analytics respectively. The legacy Analytics route redirects to Overview under the verified guard. Planned entries in `navigation.js` supply child routes for the shared Coming Soon component and appear in a native sidebar disclosure. An unknown dashboard subpath renders Not Found within the verified dashboard branch. The config also supplies the page title and both navigation variants, with exact active matching for the index. Sidebar collapse state lives in the layout and lasts for the current dashboard visit. Below the desktop breakpoint, a native modal dialog contains the navigation and restores focus after dismissal. [Native modal dialog](https://developer.mozilla.org/en-US/docs/Web/API/HTMLDialogElement/showModal)

The route modules use `React.lazy`. Suspense boundaries sit around the auth and dashboard outlets so the shell, store, and theme remain available during child-page transitions. The shared Loader announces a pending page module. Public Home and the small Not Found component load with the entry. [React route component loading](https://react.dev/reference/react/lazy)

### Dashboard overview

The lazy overview route uses the monitor service and `useMonitorData` for one validated statistics response per range or refresh. Authentication stays in the existing session coordinator. The account key discards the previous overview state on identity changes, and request cleanup aborts obsolete reads. Only local React state holds the range and response. A rate-limit failure disables the range and retry controls for the supplied wait.

The shared metric cards display backend aggregates directly in one, two, or four columns according to viewport width. Monitor overview cards show uptime, average response time and total checks for the selected range. Outcome counts cover that full range. The last check time and up to eight recent checks use the same window. The client validates response types and displays server-provided outcomes, with generic text for unrecognized failure codes. The reusable Recharts panels load independently from the Overview route and share a themed tooltip and accessible paginated tables. They keep null observations as gaps, distinguish empty series from zero measurements, and display ranges, bucket starts and snapshots in the browser’s local time zone. Chart intervals remain aligned to UTC. [Statistics API](api.md#statistics)

### Monitor details performance

The detail view places monitor identity and routine actions first, then latest availability, manual-result feedback, performance, history, and saved configuration. It keys its local state by account and monitor ID and loads configuration, statistics, and history separately under the existing session coordinator. Each response identifies the target revision in its own database snapshot. A revision mismatch hides the older or otherwise incompatible panel and offers one user-initiated refresh. A statistics or history 404 triggers a configuration refresh. The separate requests cannot provide an atomic view or detect a target change after the snapshots were read.

The shared range control keeps Retry-After as a deadline in the read hook, including while configuration reloads and the control is temporarily unmounted. A confirmed local change refreshes configuration and statistics and clears the previous manual result. A confirmed manual check or reconciled attempt refreshes statistics and history and retains its separate result. Refreshes initiated by confirmations wait out an active deadline. Analytics reads never execute a check. Visible tabs poll every minute when live updates are unavailable. The Overview and detail routes import the same lazy Recharts panels.

### Monitor check history

The history repository uses one owner-scoped statement. It left-joins a bounded lateral query so an empty owned history is distinguishable from a missing or foreign monitor. The statement uses the database clock for the half-open UTC window, caps it at retention, and classifies the returned rows against the monitor revision from the same snapshot. Optional outcome and source predicates use fixed fragments and bound parameters. The existing current-target and all-target history indexes support their respective sort orders.

The versioned history cursor binds the monitor and effective filters to the last returned timestamp and UUID. PostgreSQL formats the boundary with six fractional digits so Node.js never truncates it through a Date. A current-target cursor also includes the revision, and the next request rejects it if that revision changed. Cursors are unsigned. Every page checks ownership and retention independently. Concurrent inserts, edits, expiration, and deletion can change later pages because pagination keeps a boundary instead of a database snapshot open across requests.

The history panel validates each result and uses local filters and visited cursors inside the account-and-monitor keyed detail route. Changing a filter cancels the obsolete request and starts from the first page. Confirmed manual results and confirmed monitor mutations also reload history from the first page. An active retry deadline delays requested reads across filter callbacks and control remounts. A history 404 refreshes configuration. History, configuration, and statistics can represent different request snapshots.

### Frontend incident history

The verified dashboard lazy-loads `/dashboard/incidents`. Monitor Details links to the same page with a `monitorId` query parameter. Invalid links stop before a request. Missing or inaccessible monitors offer a return to all incidents.

The incident service uses the shared monitoring request helper and session coordinator for [incident reads](api.md#incident-history). Zod validates the lifecycle fields, filter scope, order and pagination. The page requests ten rows at a time, forwards opaque cursors unchanged and resets pagination on filter changes. It displays timestamps in the browser's local time zone and calculates closed durations from the two UTC instants.

Account and monitor changes remount the history. Replaced reads are aborted. A manual refresh can retain the same page during network failures, rate limits or server errors. Retry controls respect `Retry-After`. The page does not poll.

### Frontend monitor management

The verified dashboard branch lazy-loads the monitor list and details pages. `monitorService.js` uses the shared Axios client, validates response envelopes, and returns normalized errors. The two pages share the native dialog, form, state badges, and action controls. Local hooks isolate saved data and pending actions by account and route. Reads abort when replaced or unmounted, and the coordinator also discards stale session results.

Monitor GETs use shared origin Web Locks and a cookie-verified account precondition. The client checks the response account and session generation before accepting data. Expired reads release their shared lock before coordinated recovery and can retry once. Monitor calls bypass the optional Axios recovery interceptor. Writes retain exclusive locking and account confirmation. If access expires during a write, the coordinator rechecks or restores the session and asks the user to submit again. A timeout, transport failure, or uncertain server response requires refreshing saved state before repeating any write in the view. Payloads stay in local form state. The list only knows the returned page and cursor, with the selected filter preserved on routine updates.
