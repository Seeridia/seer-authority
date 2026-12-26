#!/bin/sh
set -eu
# The host user's files stay private. Only the database entrypoint starts
# as root. Stage postgres-owned copies on tmpfs before the official uid drop.
install -d -o postgres -g postgres -m 0700 /run/seed/db
install -o postgres -g postgres -m 0600 /run/source/password /run/seed/db/password
if [ ! -s "$PGDATA/PG_VERSION" ]; then
  install -o postgres -g postgres -m 0600 /opt/seer/roles.sql /docker-entrypoint-initdb.d/10-roles.sql
  for role in migrate web keys operator mail backup; do
    install -o postgres -g postgres -m 0600 "/run/source/$role" "/run/seed/db/$role"
  done
fi
exec /usr/local/bin/docker-entrypoint.sh postgres
