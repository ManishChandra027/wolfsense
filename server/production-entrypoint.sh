#!/bin/sh
set -eu
# Only in the backend's private network namespace. A failed rule stops startup.
nft -f - <<'RULES'
table inet wolfsense {
  chain output {
    type filter hook output priority -110; policy drop;
    ct state established,related accept
    ip daddr 127.0.0.11 udp dport 53 accept
    ip daddr 127.0.0.11 tcp dport 53 accept
    ip daddr 127.0.0.1 tcp dport 5000 accept
    ip daddr 172.30.51.2 tcp dport 5432 accept
    ip daddr { 0.0.0.0/8, 10.0.0.0/8, 100.64.0.0/10, 127.0.0.0/8, 169.254.0.0/16, 172.16.0.0/12, 192.0.0.0/24, 192.0.2.0/24, 192.88.99.0/24, 192.168.0.0/16, 198.18.0.0/15, 198.51.100.0/24, 203.0.113.0/24, 224.0.0.0/3 } reject
    meta nfproto ipv4 tcp dport { 80, 443, 465, 587 } accept
    reject
  }
}
RULES
exec setpriv --reuid=node --regid=node --clear-groups --bounding-set=-all \
  --no-new-privs node src/server.js
