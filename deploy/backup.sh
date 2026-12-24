#!/bin/sh
set -eu
cd "$(dirname "$0")"
umask 077
dir=/var/backups/wolfsense
mkdir -p "$dir"
chmod 700 "$dir"
tmp=$(mktemp "$dir/.partial.XXXXXXXX")
trap 'rm -f "$tmp"' EXIT
sh compose.sh exec -T db sh -ec 'exec pg_dump -U postgres -Fc "$POSTGRES_DB"' > "$tmp"
sh compose.sh exec -T db pg_restore --list < "$tmp" > /dev/null
out="$dir/$(date -u +%Y%m%dT%H%M%SZ)-${tmp##*.}.dump"
mv "$tmp" "$out"
printf '%s\n' "$out"
