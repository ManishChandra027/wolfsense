# Deployment readiness

Version 2.0.0 is a code release for controlled local use. Production Nginx and WSS remain unverified. Socket updates require a single process. Production incident email remains disabled. Leave production check execution off until the actual hosting environment has passed the network verification below.

## Edge, sessions, and traffic

- Serve the built client and `/api/v1` on one HTTPS origin. Set exact trusted origins and verify Secure cookies, HSTS, request limits, and the SPA fallback.
- Set and test a CSP for the React document, including its startup script and notification styles. Verify a frame policy. Express already sends an API-specific CSP.
- Review proxy and trusted client-IP handling. Application limits use the direct socket peer and currently reset on restart. Verify client rate limits at the intended edge.
- Run one monitoring application process. Shared execution guards, cooldowns, and background recovery jobs are local to that process.

## Outbound monitoring

- Independently verify isolated egress and trusted DNS. Block internal networks, cloud metadata, and WolfSense-owned destinations, including public infrastructure that belongs to the deployment.
- Apply and verify outbound request-rate and bandwidth limits. Keep monitoring traffic away from routes that expose service credentials.
- Verify the network from the intended runtime. `MONITOR_PRODUCTION_EGRESS_CONFIRMED` records an operator decision. It cannot run that verification.

## Data and operations

- Review least-privilege runtime and migration roles separately.
- Define backup scheduling, encryption, retention, and recovery objectives. Run a restore drill in a separate environment and verify both data and application behavior.
- Define authentication-data cleanup that preserves refresh replay evidence and recovery quotas for as long as they are needed.
- Verify SMTP provider authentication and delivery to an authorized inbox. The test suite uses fake delivery.
- Measure scheduler throughput, sustained HTTP load, pool contention, and history growth with a realistic workload.
- Configure operational log collection, request ID correlation, alerts, and restart and recovery procedures. Decide how to handle process-local recovery work that may be lost during an abrupt stop.
- Complete screen-reader testing and review accessibility across supported browsers.

The local release check uses `pg_dump` and `pg_restore` between two disposable PostgreSQL databases. This exercises schema and data recovery under fixture permissions. Production credentials, backup storage, and recovery procedures need their own verification. [Security findings and test evidence](security-verification.md)
