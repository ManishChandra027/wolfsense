#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
exec docker compose -p wolfsense-prod --env-file /etc/wolfsense/production.env \
  -f compose.yaml -f compose.production.yaml "$@"
