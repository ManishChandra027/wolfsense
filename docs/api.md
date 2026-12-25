# WolfSense API

All paths below are relative to `/api/v1`. Browser clients use the same origin as the API. [Local setup](../README.md#getting-started)

- Keep the cookies returned by login and send them on requests that need a session. Auth, monitor, alert and incident responses use `Cache-Control: no-store`.
- Every auth, alert or monitor write requires `X-CSRF-Protection: 1`. If an `Origin` header is present, it must match the allowlist exactly. Cross-site Fetch Metadata, a literal `null` origin, and missing CSRF headers are rejected with `403 CROSS_SITE_REQUEST`, `UNTRUSTED_ORIGIN`, or `CSRF_HEADER_REQUIRED`.
- Success responses have `success: true`, `message`, and `data` where listed. Error responses contain `success: false`, `message`, `code`, and `requestId`, with optional safe `details` for validation. The generated `X-Request-Id` header correlates with server logs.
- Shared errors include `400 INVALID_JSON` or `VALIDATION_ERROR`, `413 PAYLOAD_TOO_LARGE` above 100 KB, `429 RATE_LIMITED` with `Retry-After`, and `500 INTERNAL_SERVER_ERROR`. The API returns `404 ROUTE_NOT_FOUND` for unknown routes.

## Administrator reads

Both endpoints require a verified administrator and return uncached responses. A missing session returns 401. Non-admin or unverified accounts receive 403. Invalid or unknown query fields return 400.

- `GET /admin/stats` accepts no parameters. Data contains `totalUsers`, `activeUsers`, `suspendedUsers`, `totalMonitors`, `activeMonitors`, `pausedMonitors` and `activeMonitorLimit`. Active accounts include every unsuspended user regardless of email verification or session activity.
- `GET /admin/users` accepts optional `search` (literal case-insensitive name or email substring, up to 254 characters), `status` (`all`, `active`, `suspended`), `limit` (1–20, default 10) and `cursor`. Rows are newest first, ordered by registration time and UUID. Pass `data.pagination.nextCursor` with the same search and status for the next page.
- Each entry in `data.users` includes the public user fields, UTC `createdAt`, `totalMonitors` and `activeMonitors`. Treat search terms and cursors as private account information.

## Global application settings

Verified administrators can read `GET /api/v1/admin/settings` and send a CSRF-protected `PATCH /api/v1/admin/settings`. Both return `registrationEnabled`, `monitoringEnabled` and `incidentEmailsEnabled` in `data`. All default to true. Send a nonempty subset of these keys with JSON boolean values. Omitted settings retain their values.

- Public `GET /api/v1/auth/registration-status` returns only `registrationEnabled` in `data`. Disabled registration rejects new accounts with 403 `REGISTRATION_DISABLED`. Login, verification and password recovery remain available.
- Authenticated users see `monitoringEnabled` on their user record. Disabling monitoring stops scheduler reservations, cancels local checks and rejects manual checks with 403 `MONITORING_DISABLED`. Individual pauses, suspensions and history survive. When enabled again, eligible overdue monitors run once and schedule from the current time.
- Disabling incident emails suppresses opening and recovery messages. Incident tracking and saved opt-ins continue. Re-enabling permits future eligible notifications subject to existing mail configuration. Messages already handed to SMTP cannot be recalled.

## Admin monitor management

Verified administrators use `/admin/monitors` in the dashboard. The following API paths use the same session and CSRF requirements as the suspension endpoint for writes.

- `GET /admin/monitors` returns `data.monitors` and cursor pagination. Supports `search` for monitor name or URL, `owner` for owner name or email, exact `ownerId`, `limit` (1–20, default 10), `cursor` and `status` (all, active, paused, admin-paused, pending, up, down or unknown). Use the same filters between pages. Active status reflects the latest stored observation for the current target revision.
- `POST /admin/monitors/:monitorId/pause` enforces an administrator pause, including on an already paused monitor. Normal owner edits preserve the restriction. Owner resume returns `403 MONITOR_ADMIN_PAUSED`.
- `POST /admin/monitors/:monitorId/resume` checks suspension and global capacity before atomically clearing the restriction and activating the monitor.
- `DELETE /admin/monitors/:monitorId` permanently removes the monitor and its history and incidents. All three actions take no body or an empty JSON object. No admin URL or interval editing is supported.

## Account suspension

`PATCH /admin/users/:userId/suspension` requires a verified administrator session, a UUID and the usual CSRF header. Send only `{"isSuspended":true}` to suspend or `{"isSuspended":false}` to reactivate. A successful request returns 200 with `data.user.id` and `data.user.isSuspended`. Repeating the current state has no effect.

Invalid input returns 400. Missing authentication returns 401. Unverified or non-admin callers and protected administrator targets return 403. Missing users return `404 USER_NOT_FOUND`.

Suspended accounts retain authentication, account settings, reads and deletion of owned monitors. Monitor creation, PATCH and manual checks return `403 ACCOUNT_SUSPENDED`. Suspension pauses active monitors and cancels open incidents. Reactivation leaves monitors paused until the owner resumes them.

## Health and readiness

| Request | Access and parameters | Response |
| --- | --- | --- |
| `GET /health` | Public, no parameters | `200`. `data` contains `status: "UP"` and a UTC `timestamp`. |
| `GET /ready` | Public, no parameters | `200` when PostgreSQL responds, `503` when unavailable. `data` contains `status`, `database`, and `timestamp`. Both status fields are `UP` or `DOWN`. The `503` uses the readiness envelope with `success: false`. |

## Authentication and account

An active access cookie is checked against a live database session. Session-protected routes can return `401 AUTH_REQUIRED`, `INVALID_ACCESS_TOKEN`, `ACCESS_TOKEN_EXPIRED`, or `SESSION_INVALID`. Verified routes also return `403 EMAIL_NOT_VERIFIED`. Public user objects contain `id`, `fullName`, `email`, `isEmailVerified`, `isSuspended`, and `role` (`USER` or `ADMIN`). Registration and profile edits reject role and suspension inputs.

| Request | Access | Input | Success | Other errors |
| --- | --- | --- | --- | --- |
| `POST /auth/register` | Public | `fullName`, `email`, `password` | `201`, `data.user`, initially unverified | `409 EMAIL_ALREADY_REGISTERED` |
| `POST /auth/login` | Public | `email` and `password` | `200`, `data.user`, sets access and refresh cookies | `401 INVALID_CREDENTIALS` |
| `GET /auth/admin` | Verified administrator | None | `200`, `data.user` | Shared session errors, `403 ADMIN_REQUIRED` |
| `GET /auth/me` | Active session | None | `200`, `data.user` | Shared session errors |
| `POST /auth/refresh` | Refresh cookie | No body needed | `200`, `data.user`, rotates both cookies | `401 REFRESH_REQUIRED`, `INVALID_REFRESH_TOKEN`, `SESSION_INVALID`, or `REFRESH_TOKEN_REUSED` |
| `POST /auth/logout` | Refresh or active access cookie, optional | No body needed | `200`, clears both cookies. Revokes the identified session when present. | `500 INTERNAL_SERVER_ERROR` if revocation fails |
| `POST /auth/send-verification-otp` | Active session | Empty body or `{}` | `200` with `data.expiresIn: 600` and `resendAfter: 60`, or `data.alreadyVerified: true` | `429 OTP_RESEND_COOLDOWN` or `OTP_SEND_LIMIT`. `503 EMAIL_SERVICE_UNAVAILABLE` or `EMAIL_DELIVERY_FAILED`. |
| `POST /auth/verify-email` | Active session | Six-digit string `otp` | `200`, `data.user` with verified email | `400 OTP_INVALID`. `429 OTP_ATTEMPTS_EXHAUSTED` or `OTP_VERIFICATION_LIMIT`. `503 EMAIL_SERVICE_UNAVAILABLE`. |
| `POST /auth/forgot-password` | Public | `email` | `202` with the same message for known and unknown accounts | `503 PASSWORD_RECOVERY_UNAVAILABLE` for missing service configuration or capacity |
| `POST /auth/verify-reset-otp` | Public | `email` and six-digit string `otp` | `200`, `data.expiresIn` and restricted `passwordResetToken` cookie | `400 INVALID_RESET_OTP`. `401 INVALID_RESET_CREDENTIAL` if the credential has already expired by response time. `503 PASSWORD_RECOVERY_UNAVAILABLE`. |
| `POST /auth/reset-password` | Reset cookie | `newPassword` | `200` after changing the password, revoking all sessions, and clearing cookies | `401 INVALID_RESET_CREDENTIAL` |
| `PATCH /auth/profile` | Verified active session | `fullName` | `200`, `data.user`, existing sessions stay active | Shared verification and session errors |
| `POST /auth/change-password` | Verified active session | `currentPassword` and `newPassword` | `200` after updating the password, revoking all sessions, and clearing cookies | `400 INVALID_CURRENT_PASSWORD` or `409 PASSWORD_CHANGED` if another change won the race |

Names are trimmed to 2–80 Unicode code points. Emails are trimmed, lowercased, and limited to 254 characters. New passwords have 8–128 Unicode code points and preserve spaces. Current passwords and login accept 1–128 code points. The new password must differ from the current one for a signed-in change. OTPs keep leading zeros.

All three cookies are host-only, HttpOnly, SameSite=Lax, and Secure in production. `accessToken` covers `/api/v1` and lasts up to 15 minutes. `refreshToken` covers `/api/v1/auth` and rotates within the original seven-day session expiry. Reusing a consumed refresh token revokes its session. `passwordResetToken` covers only `/api/v1/auth/reset-password` and has a maximum lifetime of ten minutes. Logout leaves cookies available if the server cannot confirm revocation. [Session and recovery design](architecture.md#authentication-session-lifecycle)

Verification and recovery have separate code quotas. Codes expire after ten minutes. The database enforces a 60-second resend cooldown, up to five sends per hour, five failed guesses per challenge, and ten failed guesses across recent challenges for the account. Recovery returns a generic message for account-specific failures and sends mail separately. SMTP acceptance confirms handoff to the provider. Inbox delivery depends on the provider.

### Registration example

```http
POST /api/v1/auth/register
Content-Type: application/json
X-CSRF-Protection: 1

{"fullName":"Casey Example","email":"casey@example.test","password":"illustrative-password"}
```

```json
{
  "success": true,
  "message": "Account created successfully.",
  "data": {
    "user": {
      "id": "a5ec5cc0-11d2-4d71-b05f-70cedc77d159",
      "fullName": "Casey Example",
      "email": "casey@example.test",
      "isEmailVerified": false,
      "isSuspended": false,
      "role": "USER"
    }
  }
}
```

## Monitoring

All monitor endpoints require a verified active session. UUIDs identify monitors, and the server derives ownership from the session. A missing or foreign monitor returns `404 MONITOR_NOT_FOUND` where applicable, and an unrecognized manual attempt returns `404 MONITOR_CHECK_NOT_FOUND`. GET requests require no CSRF header. All writes require it.

| Request | Input | Success | Other errors |
| --- | --- | --- | --- |
| `POST /monitors` | JSON `name`, `targetUrl`, optional `intervalSeconds` | `201` with `data.monitor`. Starts active. | `400 INVALID_MONITOR_URL` or `MONITOR_TARGET_NOT_ALLOWED`. `409 MONITOR_LIMIT_REACHED`. `503 MONITOR_DNS_UNAVAILABLE`. |
| `GET /monitors` | Query `limit`, `cursor`, `isActive` | `200` with `data.monitors` and `data.pagination` | `400 INVALID_MONITOR_CURSOR` |
| `GET /incidents` | [Incident filters](#incident-history) | `200` with `data.incidents` and `data.pagination` | `400 INVALID_INCIDENT_CURSOR` or `404 MONITOR_NOT_FOUND` |
| `GET /monitors/:monitorId` | UUID path parameter | `200` with `data.monitor` including `targetRevision` | `404 MONITOR_NOT_FOUND` |
| `PATCH /monitors/:monitorId` | Nonempty subset of `name`, `targetUrl`, `intervalSeconds`, `isActive` | `200` with `data.monitor` | `400 INVALID_MONITOR_URL` or `MONITOR_TARGET_NOT_ALLOWED` for a replacement. `503 MONITOR_DNS_UNAVAILABLE`. |
| `DELETE /monitors/:monitorId` | No body or `{}` | `200`. Permanently deletes the monitor and its observations. | `404 MONITOR_NOT_FOUND` |
| `POST /monitors/:monitorId/checks` | JSON `attemptId`, a UUID generated by the client | `201` for a newly stored `data.check` or `200` for the same stored manual attempt | See [Manual attempts](#manual-attempts) |
| `GET /monitors/:monitorId/checks/:attemptId` | Monitor and manual-attempt UUIDs | `200` with `data.check` | `404 MONITOR_CHECK_NOT_FOUND` |
| `GET /monitors/stats` | Optional `range` | `200` with a window, summary, monitor summaries, and series | `400 VALIDATION_ERROR` for unsupported query input |
| `GET /monitors/:monitorId/stats` | UUID and optional `range` | `200` with a window, summary, `monitor.targetRevision`, and series | `404 MONITOR_NOT_FOUND` or `400 VALIDATION_ERROR` |
| `GET /monitors/:monitorId/checks` | UUID and [history filters](#history) | `200` with `checks`, `pagination`, `targetRevision`, `range`, `from`, and `to` in `data` | `400 INVALID_HISTORY_CURSOR` or `409 STALE_HISTORY_CURSOR` |

Monitor names have 1–100 code points. URLs are capped at 2048 characters, use public HTTP port 80 or HTTPS port 443, and cannot contain credentials or fragments. DNS admission checks the returned destination addresses. Keep secrets out of paths and query strings. Intervals are 60, 300, 900, 1800, or 3600 seconds. The default is 300. GET /monitors includes `data.usage` with `used` and `limit` for all saved monitors, including paused monitors, regardless of pagination or filters. Creation at or above the account limit returns `409 MONITOR_LIMIT_REACHED`. Creation or resume at global active capacity returns `409 GLOBAL_MONITOR_LIMIT_REACHED`. The defaults are 2 saved monitors per account and 20 active monitors globally.

Monitor list, create, and update return `id`, `name`, `targetUrl`, `intervalSeconds`, `isActive`, `createdAt`, and `updatedAt`. Detail GET also returns the positive integer `targetRevision`. Only a changed canonical target increments it. Pausing clears the schedule, and resuming makes the monitor eligible for a scheduled check. [Monitor configuration](architecture.md#monitor-configuration)

For example, `GET /api/v1/monitors?limit=5&isActive=true` requests up to five active monitors. List `limit` defaults to 10 and accepts 1–20. Omit `isActive` to include both states. Use `pagination.nextCursor` with the same active filter. Pagination has `limit`, `hasMore`, and `nextCursor`. Cursors mark a position in changing data.

### Monitor detail example

Request `GET /api/v1/monitors/19b86f63-3c69-4bf8-8d2f-29883d9d4ef4` with an active access cookie. A successful response looks like this.

```json
{
  "success": true,
  "message": "Monitor retrieved successfully.",
  "data": {
    "monitor": {
      "id": "19b86f63-3c69-4bf8-8d2f-29883d9d4ef4",
      "name": "Example API",
      "targetUrl": "https://api.example.com/health",
      "intervalSeconds": 300,
      "isActive": true,
      "createdAt": "2026-12-06T09:00:00.000Z",
      "updatedAt": "2026-12-06T10:00:00.000Z",
      "targetRevision": 2
    }
  }
}
```

### Manual attempts

Check results contain `id` (the attempt UUID), `monitorId`, `source`, `outcome`, `statusCode`, `responseTimeMs`, `durationMs`, `failureCode`, `checkedAt`, and `isHistorical`. A target's HTTP 500 can be a stored `DOWN` observation with API status 201. A zero-millisecond reading is valid. Missing readings are `null`.

| HTTP status | Meaning |
| --- | --- |
| 409 | `MONITOR_PAUSED`, `MONITOR_CHECK_IN_PROGRESS`, `MONITOR_CHECK_CONFLICT`, or `MONITOR_TARGET_CHANGED` |
| 429 | `MONITOR_CHECK_COOLDOWN` with `Retry-After`. A completed execution starts a 60-second cooldown. |
| 503 | `MONITOR_EXECUTION_DISABLED`, `MONITOR_RETENTION_UNAVAILABLE`, `MONITOR_CHECK_BUSY`, or `MONITOR_CHECK_CANCELLED` |
| 500 | `MONITOR_CHECK_PERSISTENCE_FAILED` |

If the outcome of a POST is uncertain, query the stored attempt using the same ID. The GET remains available with execution disabled. A 404 means the result is unconfirmed, for example if it was never stored or has expired.

### Statistics

Use `range=1h`, `24h` (default), `7d`, or `30d`. Both endpoints return `range`, inclusive `from`, exclusive `to`, and `bucketInterval` (`1m`, `15m`, `1h`, or `6h` respectively). UTC series buckets include `bucketStart` and the metric fields below. Empty buckets have zero counts and null metrics.

- Metrics are `totalChecks`, `upChecks`, `downChecks`, `unknownChecks`, `uptimePercentage`, `averageResponseTimeMs`, and `responseSampleCount`. The summary adds `manualChecks` and `scheduledChecks`.
- Dashboard summaries add `totalMonitors`, `activeMonitors`, `pausedMonitors`, `upMonitors`, `downMonitors`, `unknownMonitors`, and `pendingMonitors`. Each entry in `monitors` has `id`, `name`, `endpoint` (host and path only), `isActive`, `latestOutcome`, `latestCheckAt`, `uptimePercentage`, `averageResponseTimeMs`, `totalChecks`, `upChecks`, `downChecks`, `unknownChecks`, and `recentChecks`. Counts cover the full selected range. The latest status, timestamp and up to eight recent checks (oldest first) use the same range and current target. With no matching checks, the latest fields are null and `recentChecks` is empty.
- Monitor GETs accept an optional `X-WolfSense-Account` precondition. Authentication still uses the access cookie. A mismatch returns 409 `SESSION_CHANGED` before monitor lookup. Matching requests receive the confirmed account ID in the same response header. Deploy the API before the client and preserve the header in both directions.
- Per-monitor statistics include a top-level `schedulerStatus` (`available`, `unavailable` or `unknown`). Availability reflects recent successful polling in this process, not an individual check result. Paused monitors do not run automatically.
- Per-monitor `monitor` has `id`, `name`, `isActive`, `targetRevision`, `latestOutcome`, `latestCheckAt`, `latestStatusCode`, `latestResponseTimeMs`, `latestFailureCode`, and `recentChecks` (up to 60 current-target checks in the selected range, oldest first). The last retained observation for the current revision can predate the chosen window.

Uptime is `UP / (UP + DOWN) × 100`. Mean latency includes every measured response, including errors and zero-millisecond readings. Account totals use the underlying current-revision samples. [Statistics design](architecture.md#monitoring-statistics)

### History

| Filter | Values | Default |
| --- | --- | --- |
| `range` | `1h`, `24h`, `7d`, `30d` | `24h` |
| `outcome` | `UP`, `DOWN`, `UNKNOWN` | All |
| `source` | `MANUAL`, `SCHEDULED` | Both |
| `revision` | `current` or `all` | `current` |
| `limit` | 1–50 | 20 |
| `cursor` | Previous `pagination.nextCursor` with the same monitor and filters | First page |

Rows use the check shape above. With `revision=all`, previous targets report `isHistorical: true`. If a target changes between current-target pages, restart at page one on `409 STALE_HISTORY_CURSOR`. History and statistics exclude observations beyond their supported retention window, and a request can see a different snapshot from an earlier page.

### Incident history

`GET /api/v1/incidents` lists incidents across all monitors owned by the verified account, including paused monitors and previous target revisions. A read never starts a check or changes incident state.

| Optional parameter | Accepted values | Default |
| --- | --- | --- |
| `status` | `OPEN`, `RESOLVED`, `CANCELLED` | All states |
| `monitorId` | Monitor UUID | All owned monitors |
| `limit` | Integer from 1 to 50 | 20 |
| `cursor` | Opaque `nextCursor` from the preceding page | First page |

For example, `GET /api/v1/incidents?status=OPEN&limit=20` can return the following page.

```json
{
  "success": true,
  "message": "Incidents retrieved successfully.",
  "data": {
    "incidents": [
      {
        "id": "c216c90e-a23f-4e2f-9838-e01cb4454637",
        "monitorId": "1cce4208-7353-46aa-89ce-3655169a964d",
        "monitorName": "Storefront",
        "targetRevision": 2,
        "status": "OPEN",
        "startedAt": "2026-12-18T08:12:30.123456Z",
        "endedAt": null,
        "endReason": null,
        "isHistorical": false
      }
    ],
    "pagination": { "limit": 20, "hasMore": false, "nextCursor": null }
  }
}
```

`monitorName` is the current saved name. `isHistorical` indicates that the incident's target revision differs from the current one. UTC timestamps retain six fractional digits. The first qualifying failure supplies `startedAt`. Closed incidents have an `endedAt` and an `endReason` of `RECOVERED`, `MONITOR_PAUSED` or `TARGET_CHANGED`.

Pages sort by start time descending, then incident UUID descending. While `hasMore` is true, send `nextCursor` with the same status and monitor filters. Page size may change. Each page reflects a fresh database snapshot. An owned monitor with no matches returns an empty array.

Examples of errors include `400 VALIDATION_ERROR` for `limit=51`, `400 INVALID_INCIDENT_CURSOR` for a changed filter and `404 MONITOR_NOT_FOUND` for either a missing or another user's monitor. A missing session returns `401 AUTH_REQUIRED` and an unverified account returns `403 EMAIL_NOT_VERIFIED`.

### Request limits

Limits are independent by action and return `429 RATE_LIMITED` with `Retry-After`. Process counters are per minute. Direct-peer and identity counters are per 15 minutes. A peer is the direct IPv4 socket address or IPv6 /56. These in-memory limits reset on restart.

| Action | Process | Peer | Identity |
| --- | ---: | ---: | --- |
| Register | 120 | 10 | 5 per email |
| Login | 180 | 30 | 8 per email |
| Refresh | 300 | 60 | |
| Logout | 180 | 30 | |
| Send verification code | 120 | 20 | |
| Verify email | 180 | 60 | |
| Request recovery | 120 | 20 | 10 per email |
| Verify recovery code | 180 | 60 | 20 per email |
| Reset password | 120 | 20 | |
| Update profile | 120 | 30 | 20 per account |
| Change password | 60 | 15 | 5 per account |
| Create monitor | 120 | 30 | 20 per account |
| Read monitor, history, incidents or stored attempt | 600 | 300 | 180 per account |
| Edit or delete monitor | 180 | 60 | 40 per account |
| Manual check | 30 | 20 | 10 per account |
| Dashboard or monitor statistics | 120 | 60 | 40 per account |

## Alert preferences

Verified sessions can GET or PATCH `/alerts/preferences` with no query parameters. PATCH accepts only `{"emailEnabled":true}` or `{"emailEnabled":false}` and requires the usual CSRF header. Both return HTTP 200 with the standard success envelope and data such as `{"emailEnabled":true,"deliveryConfigured":false}`. The first field is the saved account choice. The second reports global delivery availability and cannot guarantee delivery.

The session determines ownership. An optional X-WolfSense-Account mismatch returns 409. Invalid input returns 400, missing authentication 401, verification or CSRF failure 403 and shared monitoring rate limits 429. Repeating the same update has no additional effect. After an uncertain save, read the preference before another edit.
