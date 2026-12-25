# WolfSense 4.0.0 | Upgrade from V3 on EC2

Operator runbook for the existing single-host deployment. Production is pending. Use one Bash SSH session in the existing checkout. Run one block at a time and stop on errors or unexpected output. Never share secrets, cookies, raw environment files or database dumps. Leave RareWolf, host Nginx, certificates, DNS, firewall and existing volumes alone.

## 1. Record the baseline

After approving the candidate, push it yourself from your development checkout with `git push origin main`. Record the full SHA from `git rev-parse HEAD`. Do not tag yet. On EC2 run the following.

```bash
cd ~/wolfsense
wolf() { sudo sh deploy/compose.sh "$@"; }
OLD=$(git rev-parse HEAD)
echo "$OLD"
git status --short
git describe --tags --always
git log -1 --oneline
wolf ps -a
wolf exec -T backend node -p "require('./package.json').version"
wolf exec -T db psql -U wolf_migrator -d wolfsense -Atc 'SELECT count(*) FROM wolf_ledger.pgmigrations'
free -h
nproc
df -h / /var/lib/docker /var/backups
sudo docker system df
sudo docker stats --no-stream $(wolf ps -q)
sudo stat -c '%a %U' /etc/wolfsense/production.env
```

Expect a clean tree, V3.0.0 (tag commit `9249c7f314b3203be76bd957a455b758df94db1a`), 11 migrations, healthy services and root-only secrets (600 root). Reconcile any differences first. Allow room for a full restore, dump, build cache and both versions of images. Avoid building under memory pressure. Keep the old SHA and all backup paths in private operator notes.

## 2. Back up and test recovery

```bash
ENV_COPY=/etc/wolfsense/pre-v4-$(date -u +%Y%m%dT%H%M%SZ).env
sudo install -m 600 /etc/wolfsense/production.env "$ENV_COPY"
echo "$ENV_COPY"
counts() { wolf exec -T db psql -X -v ON_ERROR_STOP=1 -U postgres -d wolfsense -c 'SELECT (SELECT count(*) FROM users) users, (SELECT count(*) FROM auth_sessions) sessions, (SELECT count(*) FROM monitors) monitors, (SELECT count(*) FROM incidents) incidents'; }
backup_check() {
  DUMP=$(sudo sh deploy/backup.sh) &&
  sudo test -s "$DUMP" &&
  sudo sha256sum "$DUMP" &&
  sudo sh deploy/restore-check.sh "$DUMP"
}
counts
backup_check
```

The repository scripts create a private custom dump and restore it to a temporary database. Check users, monitors and 11 ledger rows. Secure a separate encrypted off-host copy of the dump and secrets using your existing backup process. Local files cannot protect against host loss.

## 3. Pin the approved revision and build before downtime

```bash
read -rp 'Paste the reviewed full V4 SHA: ' RC
git fetch origin main
test "$(git rev-parse origin/main)" = "$RC" && git merge-base --is-ancestor "$OLD" "$RC" && git switch --detach "$RC"
git rev-parse HEAD
git status --short
sudo nano /etc/wolfsense/production.env
```

Confirm HEAD equals the approved SHA and the tree is clean. In nano add or update only these two positive integers, once each. Save with Ctrl+O, Enter, Ctrl+X.

```dotenv
MAX_MONITORS_PER_USER=2
MAX_ACTIVE_MONITORS_GLOBAL=20
```

Keep DOMAIN, FRONTEND_PORT=8080, POSTGRES_DB=wolfsense, APP_DB_USER=wolf_runtime, POSTGRES_PASSWORD, MIGRATION_PASSWORD, APP_DB_PASSWORD, ACCESS_TOKEN_SECRET, OTP_HMAC_SECRET and SMTP_HOST/PORT/SECURE/USER/PASS/FROM unchanged. No new secrets. Keep the wrapper project name wolfsense-prod. Production fixes MONITOR_EXECUTION_ENABLED, MONITOR_SCHEDULER_ENABLED, MONITOR_PRODUCTION_EGRESS_CONFIRMED and INCIDENT_EMAIL_ALERTS_ENABLED to false. Database switches cannot override those restrictions.

```bash
wolf config --quiet
wolf build backend frontend
```

If the build fails, leave existing containers running. Check disk, memory and dependency access. Do not prune shared Docker resources.

## 4. Maintenance window

Notify users first. Expect a temporary outage and possibly HTTP 502 from the host proxy during the final backup, migration and startup. Duration depends on data size and host capacity. Do not start if the recovery drill failed.

```bash
wolf stop frontend backend
counts
backup_check
```

Record and protect this final write-frozen dump. Compare the restored counts again. Stop if verification fails. Keep the database running.

```bash
wolf run --rm --no-deps migrate
wolf exec -T db psql -X -U wolf_migrator -d wolfsense -c 'SELECT id,name FROM wolf_ledger.pgmigrations ORDER BY id'
counts
wolf exec -T db psql -X -U wolf_runtime -d wolfsense -c 'SELECT * FROM app_settings'
```

Expect exit 0, unchanged counts, 15 rows and one settings row with three switches enabled. [All migrations](database.md) run in order. V3 migrations 1–11 are unchanged. V4 adds 12 role (USER), 13 suspension (false), 14 admin pause (false), 15 settings. Stop before starting the app if anything differs.

```bash
wolf up -d --no-deps --force-recreate --wait backend
wolf exec -T backend printenv MAX_MONITORS_PER_USER MAX_ACTIVE_MONITORS_GLOBAL
wolf exec -T backend nft list chain inet wolfsense output
wolf up -d --no-deps --force-recreate frontend
wolf exec -T frontend nginx -t
wolf ps -a
curl -fsS http://127.0.0.1:8080/api/v1/ready
```

The explicit migration job was removed on success. A stopped migration container may refer to V3. Verify the ledger directly. Expect healthy db/backend, a running frontend, default-drop egress with link-local rejection and database UP. Only frontend should publish a port on 127.0.0.1:8080.

## 5. Promote and verify

Confirm the address belongs to the intended verified, unsuspended production account. This command is repeatable.

```bash
sudo sh deploy/compose.sh run --rm --no-deps migrate node src/cli/promote-admin.js chandramanish271@gmail.com
for path in / /api/v1/health /api/v1/ready /api/v1/auth/registration-status; do
  curl -fsS -o /dev/null -w "%{http_code} $path\n" "https://wolfsense.online$path"
done
curl -fsS https://wolfsense.online/api/v1/ready
wolf logs --tail=40 backend frontend db
sudo docker stats --no-stream $(wolf ps -q)
free -h
df -h /
```

Expect four 200s, API and database UP. Inspect logs privately. From an external Windows PowerShell terminal check that all three direct ports fail.

```powershell
foreach ($port in 8080,5000,5432) { Test-NetConnection wolfsense.online -Port $port -InformationLevel Quiet }
```

- [ ] Verify HTTPS certificate, login with an existing account, dashboard reload and authenticated WSS upgrade (DevTools Network WS status 101 and Live indicator).
- [ ] Reload the promoted session. Check /admin, /admin/users, /admin/monitors and /admin/settings. In a separate regular session verify hidden navigation, Access denied and HTTP 403 on GET /api/v1/admin/settings.
- [ ] Use only approved disposable accounts and public test URLs you control. Verify registration, automatic sign-in and verification with a consenting mailbox. Avoid unsolicited messages.
- [ ] Check usage and per-user limit. Check global capacity in the panel without exhausting production slots. Confirm admin pause prevents owner resume, admin resume respects limits and confirmed deletion removes only a test monitor.
- [ ] Suspend a test user. Verify login and history remain available, monitoring is blocked and reactivation preserves pauses.
- [ ] Record original global switches. Only in an approved quiet window toggle registration off, verify signup is blocked, restore it and verify availability. Check monitoring off, disabled message and preserved individual pauses. Reload to verify persistence. Restore each original value. Inspect incident preference and switch without triggering mail. Keep production execution and delivery disabled. Skip disruptive checks until authorized.
- [ ] Record SHA, results, skipped checks and resource usage. Send redacted results for review before approving a tag.

## 6. Troubleshoot and recover

For a 502, inspect `wolf ps -a`, readiness and backend logs. Once healthy, run `wolf exec -T frontend nginx -t && wolf exec -T frontend nginx -s reload`. For denied promotion check spelling, verification and suspension. For migration errors inspect the job output, role grants and ledger. Do not retry blindly or bypass egress controls.

**Before migration only**, or after confirming a fully rolled-back transaction with exactly the original schema and 11 entries, restore the previous configuration and rebuild V3. Use the recorded OLD and ENV_COPY variables.

```bash
git switch --detach "$OLD"
sudo install -m 600 "$ENV_COPY" /etc/wolfsense/production.env
wolf config --quiet
wolf build backend frontend
wolf up -d --no-deps --force-recreate --wait backend
wolf up -d --no-deps --force-recreate frontend
curl -fsS http://127.0.0.1:8080/api/v1/ready
```

**After migration or if uncertain**, stop writers with `wolf stop frontend backend`. Keep the original volume and take a separate diagnostic dump with `sudo sh deploy/backup.sh`. Prefer a forward fix. V3 ignores restrictions. Reversing migrations discards settings, admin pause flags, suspensions and roles. A V3 restore loses later writes. Reconcile them and obtain acceptance of any loss before switching traffic.

For full recovery follow [EC2 recovery step 13](ec2.md#13-ec2-ssh--backup-and-recovery-drill) on a **fresh isolated replacement host** with the recorded V3 SHA, prior environment and verified final V3 dump at /root/recovery.dump. Verify its checksum first. Initialize only the empty database, omit the existing ledger schema creation as shown there, restore and verify counts and 11 migrations before starting V3. Verify readiness, login and TLS before any separately authorized cutover. Never restore over the live volume or remove volumes.
