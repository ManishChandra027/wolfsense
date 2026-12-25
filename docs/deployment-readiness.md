# Deployment readiness

## V4.0.0 candidate

Based on 6040f84, including the committed signup, dashboard and access-denied changes after Tasks 01–06. [Manual upgrade and acceptance checklist](v4-upgrade.md). No EC2 deployment or tag yet.

During final QA, 315 server tests across 14 files and 111 client tests across six files passed, plus frontend lint and production build. The first server run had one stale monitor-list count mock. After adding the missing fixture the same selection passed. The live PostgreSQL admin suite also passed.

An isolated PostgreSQL 18 cluster used the production initialization script and private ledger. Applied 1–11, seeded synthetic rows, dumped and restored to a second database and migrated the source through 12–15. Compared all original fields on users, auth sessions, monitors and incidents. Checked defaults, runtime transaction rollback, restricted role updates and settings delete privileges.

Validated base Compose configuration and ran the merged production configuration locally with synthetic credentials. Built both images, initialized 15 migrations, checked HTTP 200 for frontend, health and readiness, private API/database ports, loopback frontend, default-drop metadata filtering and quota overrides 3/17. The runtime rejected insertion of a preverified user. Separate allowed insert and verification updates succeeded. Compose CLI promotion and disabled registration survived database, backend and frontend restarts.

Local Chrome automation extended the integrated fixture with disposable accounts, simulated SMTP and simulated check results. Verified 1440 px light and 375 px dark sessions, signup and verification, normal-user denial, admin overview, settings switches, empty monitor list, suspension and reactivation dialogs, disabled creation, quota display, history, cross-tab logout and sign-in. Browser coverage was selective. Admin monitor mutations, pending and failed requests also have component or API coverage. No live SMTP, external checks, production TLS/WSS or visual review of every state.

Earlier task checks reviewed separately include concurrent quota enforcement, scheduler restoration, transactional check persistence, incident lifecycle and notification suppression. These historical results are not additional final-run tests.

## V3 release verification

The operator confirmed manual deployment verification on EC2. Public checks
at [wolfsense.online](https://wolfsense.online/) returned an HTTP 301 to HTTPS,
a browser-trusted TLS 1.3 connection, and HTTP 200 for the homepage and a
direct reload of [Monitoring workflow](https://wolfsense.online/monitoring-workflow).
[Health](https://wolfsense.online/api/v1/health) and
[readiness](https://wolfsense.online/api/v1/ready) returned 200 with the API
and database reporting UP.

The release review did not independently inspect the running revision,
host changes, container status, port bindings, resource usage, renewal timer
or live credentials. Authenticated operations, Secure cookies, WSS, role
separation, proxy limits, network filtering and recovery have prior local
evidence below. Public probes alone cannot verify those controls. The
repository disables external checks and incident mail in the production
override. Live flag values were not collected.

## Deployment scope

Follow the
[manual EC2 guide](ec2.md) on a dedicated machine. The local stack uses HTTP.
The production override uses a separate project and volume, a single API
process and an exact HTTPS origin. Leave monitoring and incident delivery off.

## Edge, sessions, and traffic

- Serve the built client and `/api/v1` on one HTTPS origin. Set exact trusted origins and verify Secure cookies, HSTS, request limits, and the SPA fallback.
- Set and test a CSP for the React document, including its startup script and notification styles. Verify a frame policy. Express already sends an API-specific CSP.
- Keep the API private. With Compose proxy mode enabled, only the service named `frontend` may supply a single client IP. Protect Docker DNS, network membership and that alias. Limits still reset when the API process restarts.
- Host Nginx terminates TLS and replaces forwarding headers with the socket
  address. It proxies to 127.0.0.1:8080. The production container uses
  [Nginx real IP](https://nginx.org/en/docs/http/ngx_http_realip_module.html)
  only for the exact Docker gateway 172.30.51.1. It sends one IP to Express,
  which verifies the frontend peer. **Any local process reaching port 8080
  shares the host proxy's trust.** Do not use a shared host, publish this port
  externally, enable host-wide real IP rewriting, or put a CDN in front.
  If gateway translation differs, verify the actual peer before changing the
  exact address. Never trust an entire subnet. NAT may combine clients.
- Run one monitoring application process. Shared execution guards, cooldowns, and background recovery jobs are local to that process.

## Outbound monitoring

The production backend starts a private nftables output chain before Node.
The launcher requires NET_ADMIN in its own namespace, then drops the capability
bounding set and runs as UID 1000. A failed installation stops startup. Docker
administrators can still enter as root. The policy permits established replies,
Docker DNS, the loopback readiness probe, PostgreSQL at 172.30.51.2:5432 and
public IPv4 TCP 80/443/465/587. It rejects private, metadata and link-local
destinations and other outbound traffic including IPv6. Keep the Compose
subnet, gateway, database address, edge include and firewall synchronized.
Use a dedicated private-range VPC. The policy cannot distinguish public
addresses owned by this deployment or a publicly numbered private network.
Before enabling monitoring, block the instance's public addresses and all
additional organization networks, check both DNS and IP controls and test
only destinations you own. The [EC2 metadata settings](https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/configuring-instance-metadata-options.html)
provide another boundary. Do not grant the instance an AWS role.

- Independently verify isolated egress and trusted DNS. Block internal networks, cloud metadata, and WolfSense-owned destinations, including public infrastructure that belongs to the deployment.
- Apply and verify outbound request-rate and bandwidth limits. Keep monitoring traffic away from routes that expose service credentials.
- Verify the network from the intended runtime. `MONITOR_PRODUCTION_EGRESS_CONFIRMED` records an operator decision. It cannot run that verification.

## Data and operations

- Size a single EC2 host for the combined Node, Nginx, PostgreSQL and OS working sets. Measure peak RAM and CPU during builds, checks and backups, plus disk growth and I/O for data, WAL, images and logs. Leave headroom and verify recovery after a reboot before selecting an instance size. Local smoke tests establish no production capacity guarantee.

- On a fresh production volume the bootstrap administrator creates
  `wolf_migrator` and `wolf_runtime`. Only the migrator can create public
  application objects and access the private migration ledger. PostgreSQL
  [default privileges](https://www.postgresql.org/docs/18/sql-alterdefaultprivileges.html)
  give the runtime CRUD on future public tables and sequence usage when the
  migrator creates them. Do not put unrelated sensitive tables there or create
  application tables as another owner. Review permissions after each migration.
  Keep the migration flag and private schema together across upgrades.
- Define backup scheduling, encryption, retention, and recovery objectives. Run a restore drill in a separate environment and verify both data and application behavior.
- Define authentication-data cleanup that preserves refresh replay evidence and recovery quotas for as long as they are needed.
- Verify SMTP provider authentication and delivery to an authorized inbox. The test suite uses fake delivery.
- Measure scheduler throughput, sustained HTTP load, pool contention, and history growth with a realistic workload.
- Configure operational log collection, request ID correlation, alerts, and restart and recovery procedures. Decide how to handle process-local recovery work that may be lost during an abrupt stop.
- Complete screen-reader testing and review accessibility across supported browsers.

The local release check uses `pg_dump` and `pg_restore` between two disposable PostgreSQL databases. This exercises schema and data recovery under fixture permissions. Production credentials, backup storage, and recovery procedures need their own verification. [Security findings and test evidence](security-verification.md)

## Task 05 local evidence

Docker Desktop Linux Engine 29.10.2 and Compose 5.8.1 ran a disposable production
override on loopback 18751. A clean snapshot excluded unrelated work. Test
credentials and a self-signed test certificate were temporary.

- Both images built. PostgreSQL ran all 11 migrations in `wolf_ledger`.
  The runtime failed public schema creation and ledger access. Checks confirmed
  CRUD without TRUNCATE, no temporary objects or migrator membership, and CRUD
  on a new serial-key table in a rolled-back transaction. Both roles lacked
  superuser, database creation and role creation privileges.
- Nginx validated the bootstrap and TLS templates. An isolated Nginx container
  simulated the host using Docker Desktop's host alias instead of EC2 loopback.
  HTTP redirected to HTTPS. A disposable account verified in SQL logged in with
  Secure HttpOnly cookies, received no-store responses and connected over
  authenticated WSS. Changing forged headers still produced 429 on registration
  attempt 11. A non-gateway peer could not replace its IP. The environment and
  proxy suites passed 35 tests.
- PID 1 had UID 1000 and zero effective capabilities. Docker DNS and PostgreSQL
  were reachable. Probes to private IPv4 and link-local metadata were refused,
  IPv6 metadata was unreachable, and the policy remained after restart. Readiness
  recovered to 200. A local idle sample was about 59 MiB API, 12 MiB frontend
  and 66 MiB database. This is not an EC2 sizing benchmark.
- Backup and restore scripts used a temporary project and output directory.
  The scratch restore and a separate fresh-schema recovery drill each recovered
  one fixture user and 11 ledger entries. The original database was preserved.
- AWS networking, public IP attribution, certificate issuance and renewal,
  authorized SMTP delivery, public monitoring, EC2 performance and off-host
  recovery remain unverified.
