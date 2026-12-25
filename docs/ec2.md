# WolfSense on one Ubuntu EC2 instance

Already running V3? Follow the [V4 upgrade and recovery guide](v4-upgrade.md) instead of repeating initial setup.

The [live application](https://wolfsense.online/) uses a single EC2 host.
These instructions cover a fresh deployment. Use a dedicated host and an
unused subdomain. Keep existing sites and DNS records separate.
Follow one numbered step at a time. Stop on any error. Share only redacted
results, never private keys, cookies, connection strings or environment files.

## 1. Local terminal — identify the reviewed commit

In PowerShell from the WolfSense repository root, inspect the outgoing commit.
Uncommitted edits stay on your computer. Do not stage them.

```powershell
git status -sb
git remote get-url origin
git log --oneline origin/main..main
git show --stat -1
```

Confirm the ManishChandra027/wolfsense remote. Choose a reviewed revision
already published on the remote. For a deployment from main, compare the
two hashes below and save the full SHA.

```powershell
git rev-parse HEAD
git ls-remote origin refs/heads/main
```

Both hashes must match. Do not force a rejected push.

## 2. AWS Console — provision a dedicated instance

1. Check regional prices and set a budget first. EC2, public IPv4, storage,
   snapshots and transfer can incur charges. Pick a region close to your users.
2. In EC2 → Instances → Launch instance, name it `wolfsense-prod`. Choose
   Canonical Ubuntu Server 24.04 LTS, x86-64. Start with 2 vCPUs, 4 GiB RAM
   (for example t3.medium) and 30 GiB encrypted gp3. Allow extra space for
   builds, PostgreSQL WAL and dumps. Review burst credit charges.
3. Create a dedicated key pair and save the PEM privately. Use a public subnet
   with an internet gateway route and a stable public IPv4 address. Record it.
   Use an IPv4-only VPC with a private RFC1918 range that does not overlap
   `172.30.51.0/24`. Do not attach an IAM role. Require IMDSv2 with response
   hop limit 1 for the host and keep metadata IPv6 disabled. Do not disable
   host metadata before cloud-init has installed the SSH key.
4. Create a separate [security group](https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/security-group-rules-reference.html).
   Allow inbound TCP 22 from your current public IPv4 /32 only, and TCP 80
   and 443 from 0.0.0.0/0. No other inbound rules. Keep outbound access for
   DNS, package downloads, time sync and SMTP submission. Do not open 8080,
   5000 or 5432. Wait for status checks to pass.

## 3. Local terminal — connect by SSH

Replace the two values. In the EC2 console, use Monitor and troubleshoot →
Get system log to compare the instance SSH host key fingerprint before accepting.

```powershell
$IP = 'YOUR_PUBLIC_IPV4'
$Key = "$HOME\Downloads\wolfsense.pem"
icacls.exe $Key /inheritance:r /grant:r "$($env:USERNAME):(R)"
ssh -i $Key "ubuntu@$IP"
```

## 4. EC2 SSH — check resources and install packages

```bash
cat /etc/os-release
uname -m
nproc
free -h
df -h /
ip route
sudo ss -lntp
```

Confirm the expected OS, capacity and available ports. Stop if this is a
shared host, the subnet overlaps a route, or another site is present.
Use the [official Docker Ubuntu repository](https://docs.docker.com/engine/install/ubuntu/).

```bash
sudo apt-get update
sudo apt-get install -y ca-certificates curl git nginx certbot openssl dnsutils
sudo install -m 0755 -d /etc/apt/keyrings
sudo curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
sudo chmod a+r /etc/apt/keyrings/docker.asc
sudo tee /etc/apt/sources.list.d/docker.sources >/dev/null <<'EOF'
Types: deb
URIs: https://download.docker.com/linux/ubuntu
Suites: noble
Components: stable
Architectures: amd64
Signed-By: /etc/apt/keyrings/docker.asc
EOF
sudo apt-get update
sudo apt-get install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
sudo systemctl enable --now docker nginx certbot.timer
sudo docker version
sudo docker compose version
sudo docker network ls
```

Use current Docker Engine 28+ for [loopback publishing](https://docs.docker.com/engine/network/port-publishing/).
Check existing Docker networks for overlap. Keep Docker access restricted to sudo.

## 5. EC2 SSH — check out the exact revision

```bash
cd ~
git clone https://github.com/ManishChandra027/wolfsense.git wolfsense
cd ~/wolfsense
git switch --detach YOUR_REVIEWED_COMMIT_SHA
git rev-parse HEAD
git status --short
```

For a private repository use authorized read-only access. Never embed a token
in a URL. Confirm the hash from step 1 and a clean working tree.

## 6. EC2 SSH — configure production secrets

Run once for a fresh installation. Keep the same shell for later steps.
The generator refuses to overwrite an existing file.

```bash
sudo install -d -m 700 /etc/wolfsense
sudo python3 - <<'PY'
from pathlib import Path
import os, secrets
os.umask(0o077)
template = Path('.env.production.example').read_text()
with open('/etc/wolfsense/production.env', 'x') as out:
    for line in template.splitlines():
        if line in ('POSTGRES_PASSWORD=', 'MIGRATION_PASSWORD=', 'APP_DB_PASSWORD=',
                    'ACCESS_TOKEN_SECRET=', 'OTP_HMAC_SECRET='):
            line += secrets.token_hex(32)
        print(line, file=out)
PY
sudo nano /etc/wolfsense/production.env
```

Fill `DOMAIN` with one lowercase DNS name without scheme, path or port.
Keep port 8080, the database name and role unchanged. Supply the SMTP host,
username, password and authorized sender address. Use 587 with
`SMTP_SECURE=false` for STARTTLS or 465 with `true` for implicit TLS.
Use single quotes around literal values containing dollar signs or hashes.
Save with Ctrl+O, Enter, Ctrl+X. Keep a separate encrypted recovery copy.

```bash
cd ~/wolfsense
wolf() { sudo sh deploy/compose.sh "$@"; }
DOMAIN=$(sudo sed -n 's/^DOMAIN=//p' /etc/wolfsense/production.env)
printf '%s\n' "$DOMAIN"
sudo stat -c '%a %U' /etc/wolfsense/production.env
wolf config --quiet
```

Expect the exact hostname, `600 root` and successful validation. Repeat this
block after reconnecting. Avoid plain `config` and unfiltered container
inspection because environment values are sensitive. The wrapper pins project
`wolfsense-prod` and both Compose files. Do not use the local stack on EC2.

## 7. DNS provider — point only the new name

Create an A record for the unused subdomain pointing to the stable EC2 IPv4.
Use DNS-only mode, no CDN proxy, and a short initial TTL such as 300 seconds.
Do not add AAAA or alter existing records. If the name is occupied, stop.

## 8. Local terminal — verify DNS

```powershell
$Domain = 'YOUR_NEW_HOSTNAME'
Resolve-DnsName $Domain -Type A
Resolve-DnsName $Domain -Type AAAA
```

Wait for the correct A record. No IPv6 address is expected.

## 9. EC2 SSH — build and verify privately

```bash
free -h
nproc
df -h / /var/lib/docker
wolf build --pull backend frontend
wolf up -d
wolf ps -a
wolf logs --tail=30 migrate
wolf exec -T frontend nginx -t
curl -fsS http://127.0.0.1:8080/api/v1/ready
wolf exec -T db psql -U wolf_migrator -d wolfsense -c 'SELECT count(*) FROM wolf_ledger.pgmigrations'
wolf exec -T db psql -U wolf_runtime -d wolfsense -c "SELECT current_user, has_schema_privilege('public','CREATE'), has_schema_privilege('wolf_ledger','USAGE')"
wolf exec -T backend sh -c 'grep -E "Uid|CapEff|NoNewPrivs" /proc/1/status'
wolf exec -T backend nft list chain inet wolfsense output
sudo docker ps --format 'table {{.Names}}\t{{.Ports}}'
```

Expect healthy db and API, migration exit 0, 15 ledger entries at this revision,
two false permissions, UID 1000, zero effective capabilities, no-new-privileges
and only 127.0.0.1:8080 published. Stop if any check fails. Never bypass a
failed firewall or grant the API superuser privileges.

## 10. EC2 SSH — issue the certificate before exposing the app

Use the dedicated [Certbot webroot](https://eff-certbot.readthedocs.io/en/stable/using.html#webroot).
The first virtual host only serves challenges. Check the hostname again.

```bash
echo "$DOMAIN"
dig +short A "$DOMAIN"
sudo install -d -m 755 /var/www/wolfsense/.well-known/acme-challenge
sed "s/DOMAIN_NAME/$DOMAIN/g" deploy/acme.conf | sudo tee /etc/nginx/sites-available/wolfsense >/dev/null
sudo ln -s /etc/nginx/sites-available/wolfsense /etc/nginx/sites-enabled/wolfsense
sudo nginx -t && sudo systemctl reload nginx
sudo certbot certonly --webroot -w /var/www/wolfsense -d "$DOMAIN"
sudo certbot certificates
```

Enter your own renewal email and review the terms. Confirm the certificate
directory matches the domain exactly before proceeding.

```bash
sed "s/DOMAIN_NAME/$DOMAIN/g" deploy/nginx.conf | sudo tee /etc/nginx/sites-available/wolfsense >/dev/null
sudo nginx -t && sudo systemctl reload nginx
sudo install -d /etc/letsencrypt/renewal-hooks/deploy
printf '%s\n' '#!/bin/sh' 'nginx -t && systemctl reload nginx' | sudo tee /etc/letsencrypt/renewal-hooks/deploy/wolfsense >/dev/null
sudo chmod 755 /etc/letsencrypt/renewal-hooks/deploy/wolfsense
sudo certbot renew --dry-run
systemctl list-timers certbot.timer
```

## 11. Local terminal and browser — public acceptance

```powershell
curl.exe -I "http://$Domain/monitoring-workflow"
curl.exe -fsS "https://$Domain/api/v1/health"
curl.exe -fsS "https://$Domain/api/v1/ready"
curl.exe -fsS -H "X-Forwarded-For: 192.0.2.55" "https://$Domain/api/v1/health"
foreach ($Port in 8080,5000,5432) { Test-NetConnection $IP -Port $Port -InformationLevel Quiet }
```

Expect 301 to the same HTTPS path, healthy JSON and three failed TCP
connections. Check both the security group and Docker publishing even if
UFW is enabled. Repeat the forged-header request from another network.

In a browser, open and reload `/monitoring-workflow`. Register a test account
using your authorized inbox, verify the OTP, log in and inspect Secure,
HttpOnly cookies without copying their values. On the dashboard check for
one WSS 101 upgrade at `/api/v1/live/`. Create, edit and delete a monitor
for a public target you control. Keep external checks and incident email off.

## 12. EC2 SSH — confirm identity, recovery and capacity

```bash
sudo tail -n 10 /var/log/nginx/access.log
wolf logs --tail=15 frontend
wolf restart --no-deps backend
wolf ps -a
curl -fsS --retry 6 --retry-delay 2 "https://$DOMAIN/api/v1/ready"
sudo docker stats --no-stream
free -h
df -h /
uptime
```

Compare the leading IP for each API request at both layers. The two networks
must show distinct actual client addresses and never the forged value. The
host log may record a raw supplied header separately. Stop if clients collapse
to a bridge address. Verify dashboard reconnect, REST reload and logout.
Record CPU, memory, disk and errors privately. A restart can briefly return 502.

## 13. EC2 SSH — backup and recovery drill

```bash
cd ~/wolfsense
DUMP=$(sudo sh deploy/backup.sh)
sudo stat -c '%a %U %s' "$DUMP"
sudo sh deploy/restore-check.sh "$DUMP"
```

The root-only custom dump must be nonempty with mode 600. Compare the
restored counts to the source. The check creates a new database on the same
cluster, restores with the existing roles and drops only that scratch database.
Allow space for a second database. Use only trusted archives. PostgreSQL
[restore](https://www.postgresql.org/docs/18/app-pgrestore.html) executes SQL.
Keep encrypted off-host copies and the matching role credentials separately.
Take a daily dump and one before each update, retain at least seven daily
copies, and repeat restore drills. A local dump alone cannot survive host loss.

For disaster recovery use a **new, empty replacement host**. Repeat steps
1–6 with the saved revision and secrets. Build the images, start only the fresh
database with `wolf up -d --wait db`, then restore into its empty initialized
database before running migrations. The init script already created the
private ledger schema. Exclude its CREATE statement from the restore list.
Never do this on the active database.

```bash
sudo sh -c 'sh deploy/compose.sh exec -T db pg_restore -l < /root/recovery.dump' > recovery.list
sed -i '/ SCHEMA - wolf_ledger /d' recovery.list
wolf cp recovery.list db:/tmp/recovery.list
sudo sh -c 'sh deploy/compose.sh exec -T db pg_restore -L /tmp/recovery.list -U postgres -d wolfsense --single-transaction --exit-on-error < /root/recovery.dump'
wolf up -d
```

Validate counts and the application before any traffic change. Credentials
are initialized only on an empty volume. Changing the env file does not
rotate existing PostgreSQL passwords.

## 14. EC2 SSH — future updates and rollback

Record the current SHA and run step 13 first. Use a maintenance window.

```bash
OLD=$(git rev-parse HEAD)
git fetch origin main
git switch --detach REVIEWED_NEW_SHA
wolf config --quiet
wolf build backend frontend
wolf stop frontend backend
wolf up -d
wolf ps -a
wolf exec -T frontend nginx -t && wolf exec -T frontend nginx -s reload
curl -fsS "https://$DOMAIN/api/v1/ready"
```

Review host template changes separately with `nginx -t` before reload.
For a backwards-compatible schema, switch back with `git switch --detach "$OLD"`
and repeat the build and startup. Otherwise keep writes stopped and restore
the matching backup on a replacement host. Never blindly roll back migrations
or use `down -v`. Normal `wolf down` preserves `wolfsense-prod_pgdata`.
For 502 after API replacement reload the frontend as above. For startup
failures inspect `wolf logs --tail=50 db migrate backend` privately.
