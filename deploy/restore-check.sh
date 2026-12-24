#!/bin/sh
set -eu
test "$#" -eq 1 && test -s "$1" || { echo "Supply a trusted dump path" >&2; exit 1; }
dump=$(realpath "$1")
cd "$(dirname "$0")"
db() { sh compose.sh exec -T db "$@"; }
# Never accept a target name. Register cleanup only after creating a new database.
target=wolf_check_$(date -u +%s)_$$
db createdb -U postgres -T template0 "$target"
trap 'db dropdb -U postgres "$target"' EXIT
db psql -X -v ON_ERROR_STOP=1 -U postgres -d "$target" \
  -c "REVOKE ALL ON DATABASE $target FROM PUBLIC; GRANT CONNECT ON DATABASE $target TO wolf_migrator;"
db pg_restore -U postgres -d "$target" --exit-on-error --single-transaction < "$dump"
db sh -ec 'psql -X -v ON_ERROR_STOP=1 -U postgres -d "$1" -c "GRANT CONNECT ON DATABASE $1 TO \"$APP_DB_USER\""' sh "$target"
db sh -ec 'psql -X -v ON_ERROR_STOP=1 -U "$APP_DB_USER" -d "$1" -c "SELECT count(*) AS users FROM public.users; SELECT count(*) AS monitors FROM public.monitors;"' sh "$target"
db psql -X -v ON_ERROR_STOP=1 -U wolf_migrator -d "$target" -c 'SELECT count(*) AS migrations FROM wolf_ledger.pgmigrations'
