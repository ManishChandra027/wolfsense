# Proposed architecture

## Application structure

WolfSense will use a client-server architecture. A React client will call a REST API exposed by a single Express application under `/api/v1`. The server will start as a modular monolith organized around features such as authentication, monitors, and check history. The frontend will share a reusable application shell for navigation, theme controls, responsive layout, and authenticated views.

| Layer | Responsibility |
| --- | --- |
| Routes | Define methods and paths and attach validation, authentication, and other request middleware. |
| Controllers | Translate validated HTTP input into service calls and send responses with consistent status codes and shapes. |
| Services | Apply business rules and coordinate work across repositories and the monitoring engine. |
| Repositories | Execute raw parameterized SQL through a shared PostgreSQL connection pool and return data to services. |
| Monitoring engine | Enforce outbound request safety, execute checks with bounded time and resource use, and report outcomes independently of HTTP handlers and scheduling. |
| Scheduler | Determine when active monitors are due and invoke the check workflow. Manual checks use the same workflow. |
| Error handling and logging | Translate failures into safe API responses centrally and record structured operational events with Pino, excluding credentials and other sensitive data. |

Backend validation applies at the request boundary, and operations on monitors and their check history enforce owner scoping. The monitoring engine must enforce SSRF protections before any outbound checks are enabled, including destination validation after DNS resolution and on redirects. Stored timestamps use UTC.

## Implemented database lifecycle

- `config/env.js` validates `DATABASE_URL`. `db/index.js` creates a single node-postgres pool on first use. Importing the Express application opens neither HTTP nor database connections.
- The pool allows up to 10 connections per process and closes idle clients after 30 seconds. Initial settings bound connection or pool acquisition to 5 seconds, client query execution to 5 seconds, and PostgreSQL statement execution to 4 seconds. A pool listener reports unexpected idle-client errors without logging connection details.
- Startup runs `SELECT 1;` before opening the HTTP listener. If startup fails, the process closes initialized resources and exits with a nonzero code.
- `/api/v1/health` reports HTTP liveness independently of PostgreSQL. `/api/v1/ready` uses the shared pool for a bounded `SELECT 1;` and reports HTTP 503 on failure. Individual readiness failures do not restart the process.
- SIGINT and SIGTERM share an idempotent shutdown path that stops new HTTP traffic, lets in-flight requests finish, and then ends the pool. A 10-second deadline covers both stages.

## Database schema changes

- Migrations are timestamped JavaScript ES modules in `server/migrations/`. Each file describes one schema change with `up` and, where appropriate, `down` operations.
- `server/migrate.config.mjs` reuses the validated database configuration. The node-pg-migrate CLI connects independently of the application pool and records applied migrations in `public.pgmigrations`.
- Migration execution keeps order checks, PostgreSQL advisory locking, and a shared transaction enabled. The history table lets a repeated `up` skip applied files. A successful `down` removes the corresponding history entry.
- Apply migrations explicitly after configuring the database and before starting a backend version that depends on the new schema. Deployment pipelines can use the same command as a separate step. Startup and health checks do not change the schema.

## HTTP error handling and logs

1. Request logging generates a UUID, sets the `X-Request-Id` header, and tracks completion or disconnects.
2. The JSON parser enforces the 100 KB request limit.
3. Versioned routes run. Express 5 forwards synchronous exceptions and rejected route promises.
4. Unmatched requests become a `ROUTE_NOT_FOUND` application error.
5. Centralized error handling translates trusted application errors, parser errors, and unexpected exceptions into safe JSON. If headers already went out, the terminal handler closes the interrupted response.

The request logger records one terminal event per request. The shared Pino logger adds the WolfSense context and uses the validated `LOG_LEVEL`. The request ID correlates logs with error responses. HTTP records use route patterns, leave the path field null before a route is matched, and omit request payloads and credential-bearing data. Lifecycle logs use explicit event fields and safe messages. Credential redaction backs up selective logging.

## Proposed database entities

| Entity | Responsibility | Initial fields and relationships |
| --- | --- | --- |
| `users` | Store account identity and authentication data. | ID, unique email, password hash, created and updated timestamps. |
| `monitors` | Store a user's monitoring configuration. | ID, owner via `user_id`, name, target URL, check interval, active or paused state, created and updated timestamps. A user can own many monitors. |
| `monitor_checks` | Store each monitor's check results for history and analytics. | ID, `monitor_id`, check timestamp, outcome, nullable HTTP status and response duration, and an optional safe failure category. A monitor can have many checks. |

These are proposed entities. Migrations will establish concrete types, constraints, and indexes when each feature is implemented.

## Later versions

Redis and BullMQ can take over scheduling and job delivery while workers reuse the check workflow. AWS can host the application and its data services as deployment needs grow. A future AI service can consume selected incident and telemetry context through a dedicated integration. Add modules, abstractions, and tables when the implementing task needs them.
