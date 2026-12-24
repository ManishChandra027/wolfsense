# Deployment readiness

Version 2.0.0 is a code release for controlled local use. Production Nginx and WSS remain unverified. Socket updates require a single process. Production incident email remains disabled. Leave production check execution off until the actual hosting environment has passed the network verification below.

## Edge, sessions, and traffic

- Serve the built client and `/api/v1` on one HTTPS origin. Set exact trusted origins and verify Secure cookies, HSTS, request limits, and the SPA fallback.
- Set and test a CSP for the React document, including its startup script and notification styles. Verify a frame policy. Express already sends an API-specific CSP.
- Keep the API private. With Compose proxy mode enabled, only the service named `frontend` may supply a single client IP. Protect Docker DNS, network membership and that alias. Limits still reset when the API process restarts.
- For Task 05, terminate HTTPS at the same Nginx frontend and preserve the WebSocket upgrade for WSS. Verify exact HTTPS origins, Secure cookies and distinct client IPs from separate external networks. NAT may combine clients. If a load balancer or CDN terminates TLS, first restrict ingress to that trusted edge and validate its address handling before deriving the client IP at Nginx. Never pass through arbitrary browser forwarding headers or enable blanket Express proxy trust.
- Run one monitoring application process. Shared execution guards, cooldowns, and background recovery jobs are local to that process.

## Outbound monitoring

- Independently verify isolated egress and trusted DNS. Block internal networks, cloud metadata, and WolfSense-owned destinations, including public infrastructure that belongs to the deployment.
- Apply and verify outbound request-rate and bandwidth limits. Keep monitoring traffic away from routes that expose service credentials.
- Verify the network from the intended runtime. `MONITOR_PRODUCTION_EGRESS_CONFIRMED` records an operator decision. It cannot run that verification.

## Data and operations

- Size a single EC2 host for the combined Node, Nginx, PostgreSQL and OS working sets. Measure peak RAM and CPU during builds, checks and backups, plus disk growth and I/O for data, WAL, images and logs. Leave headroom and verify recovery after a reboot before selecting an instance size. Local smoke tests establish no production capacity guarantee.

- Review least-privilege runtime and migration roles separately.
- Define backup scheduling, encryption, retention, and recovery objectives. Run a restore drill in a separate environment and verify both data and application behavior.
- Define authentication-data cleanup that preserves refresh replay evidence and recovery quotas for as long as they are needed.
- Verify SMTP provider authentication and delivery to an authorized inbox. The test suite uses fake delivery.
- Measure scheduler throughput, sustained HTTP load, pool contention, and history growth with a realistic workload.
- Configure operational log collection, request ID correlation, alerts, and restart and recovery procedures. Decide how to handle process-local recovery work that may be lost during an abrupt stop.
- Complete screen-reader testing and review accessibility across supported browsers.

The local release check uses `pg_dump` and `pg_restore` between two disposable PostgreSQL databases. This exercises schema and data recovery under fixture permissions. Production credentials, backup storage, and recovery procedures need their own verification. [Security findings and test evidence](security-verification.md)
