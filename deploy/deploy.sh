#!/usr/bin/env bash
# Runs on the VPS, started by .github/workflows/deploy.yml, which first puts the release's files in incoming/.
#
#   DEPLOY_DIR=/opt/agent-factory NEW_TAG=<commit> bash incoming/deploy.sh
#
# The site is closed (proxy and server stopped) while the database is backed up, migrated and checked, so nothing can be
# written that a rollback would lose. Until it opens again, any failure restores the previous release completely: its
# Compose file and Caddyfile, its images, and its database if the schema changed. An old server refuses a newer schema,
# so images alone cannot go back. After it opens the database is never restored automatically.
set -euo pipefail
umask 077

cd "${DEPLOY_DIR:?}"
: "${NEW_TAG:?}"
KEEP_BACKUPS=5
PREFLIGHT=agent-factory-preflight
COMPOSE_FILE=docker-compose.prod.yml

exec 9> .deploy.lock
flock -n 9 || { echo "::error::another deploy is running on this host"; exit 1; }

PREV_TAG="$(cat .deployed_sha 2>/dev/null || true)"
BACKUP=""
SCHEMA=""

compose() { IMAGE_TAG="$1" docker compose -f "$COMPOSE_FILE" "${@:2}"; }

# The caller decides what a failure means, so these functions return it instead of relying on `set -e`, which Bash
# ignores inside a condition.

# Copies a release's files, <from> to <to>. The proxy's container reads the Caddyfile, so it stays world readable.
copy_files() {
  mkdir -p "$2/deploy" &&
    install -m 644 "$1/$COMPOSE_FILE" "$2/$COMPOSE_FILE" &&
    install -m 644 "$1/deploy/Caddyfile" "$2/deploy/Caddyfile"
}

query() { compose "$1" exec -T postgres psql -U xone -d "$2" -v ON_ERROR_STOP=1 -tAc "$3" < /dev/null; }

schema() { query "$1" xone "SELECT scope, max(version) FROM schema_migration GROUP BY scope ORDER BY scope"; }

# Everything but the proxy, so the release runs without being reachable.
start_closed() {
  local services
  services="$(compose "$1" config --services | grep -vx caddy)" || return 1
  # shellcheck disable=SC2086
  compose "$1" up -d --remove-orphans --wait --wait-timeout 240 $services < /dev/null
}

# A bind mount keeps showing the old Caddyfile until the container is recreated.
open_site() { compose "$1" up -d --no-deps --force-recreate caddy < /dev/null; }

backup() {
  local file
  file="backups/pre-deploy-$(date -u +%Y%m%dT%H%M%SZ)-${PREV_TAG:0:12}.dump"
  compose "$PREV_TAG" exec -T postgres pg_dump -U xone -d xone -Fc < /dev/null > "$file.partial" || return 1
  # A dump that was cut short has no readable table of contents.
  compose "$PREV_TAG" exec -T postgres pg_restore --list < "$file.partial" > /dev/null || return 1
  mv "$file.partial" "$file" || return 1
  BACKUP="$file"
  echo "backed up the database to $file ($(du -h "$file" | cut -f1))"
}

# Restores beside the migrated database and swaps the names only when that worked.
restore_database() {
  echo "restoring the database from $BACKUP"
  query "$PREV_TAG" postgres "DROP DATABASE IF EXISTS xone_restore" &&
    query "$PREV_TAG" postgres "CREATE DATABASE xone_restore TEMPLATE template0" &&
    compose "$PREV_TAG" exec -T postgres pg_restore -U xone -d xone_restore --exit-on-error < "$BACKUP" &&
    query "$PREV_TAG" postgres "DROP DATABASE IF EXISTS xone_failed" &&
    query "$PREV_TAG" postgres "ALTER DATABASE xone RENAME TO xone_failed" &&
    query "$PREV_TAG" postgres "ALTER DATABASE xone_restore RENAME TO xone" &&
    query "$PREV_TAG" postgres "DROP DATABASE xone_failed"
}

# <attempts> <curl arguments>
reachable() {
  local attempt
  for attempt in $(seq "$1"); do
    curl -fsS --max-time 10 -o /dev/null "${@:2}" && return 0
    [ "$attempt" = "$1" ] || sleep 5
  done
  return 1
}

# Checks the closed release through its own Caddyfile, in a second proxy container without the network alias that the
# edge proxy forwards to.
preflight() {
  local ip url host failed=0
  docker rm -f "$PREFLIGHT" > /dev/null 2>&1 || true
  compose "$1" run -d --no-deps --name "$PREFLIGHT" caddy < /dev/null > /dev/null || return 1
  ip="$(docker inspect -f '{{(index .NetworkSettings.Networks "agent-factory_default").IPAddress}}' "$PREFLIGHT")" || failed=1
  for url in chat.yellowduckco.com/ chat.yellowduckco.com/api/health \
             studio.yellowduckco.com/ studio.yellowduckco.com/api/health yellowduckco.com/; do
    [ "$failed" = 0 ] || break
    host="${url%%/*}"
    if reachable 6 -H "Host: $host" "http://$ip/${url#*/}"; then echo "OK   $url (closed)"
    else echo "unhealthy before opening: $url"; failed=1; fi
  done
  docker rm -f "$PREFLIGHT" > /dev/null 2>&1 || true
  return "$failed"
}

public_healthy() {
  local url
  for url in https://chat.yellowduckco.com/ https://chat.yellowduckco.com/api/health \
             https://studio.yellowduckco.com/ https://studio.yellowduckco.com/api/health; do
    reachable 12 "$url" || { echo "unhealthy: $url"; return 1; }
    echo "OK   $url"
  done
}

record() {
  copy_files . .release
  [ "$PREV_TAG" = "$NEW_TAG" ] || printf '%s\n' "$PREV_TAG" > .previous_sha
  printf '%s\n' "$NEW_TAG" > .deployed_sha
  echo "$NEW_TAG $(date -u +%FT%TZ)" >> .deploy_history
}

diagnose() {
  compose "$NEW_TAG" ps || true
  compose "$NEW_TAG" logs --tail=80 || true
}

# <restore|keep>: whether the database may be put back.
rollback() {
  local current
  [ -n "$PREV_TAG" ] || { echo "::error::there is no previous release to roll back to"; return 1; }
  echo "rolling back to $PREV_TAG"
  compose "$NEW_TAG" stop caddy server || true
  copy_files .rollback . || return 1
  compose "$PREV_TAG" up -d --wait --wait-timeout 120 postgres < /dev/null || return 1
  if [ "$1" = restore ] && [ -n "$BACKUP" ]; then
    current="$(schema "$PREV_TAG")" || return 1
    if [ "$current" != "$SCHEMA" ]; then restore_database || return 1; fi
  fi
  start_closed "$PREV_TAG" && open_site "$PREV_TAG" && public_healthy
}

fail() {
  if rollback "$1"; then echo "::error::deploy of $NEW_TAG failed; $PREV_TAG is running again"
  else echo "::error::deploy of $NEW_TAG failed and so did the rollback; the site may be down. Backup: ${BACKUP:-none}"; fi
  exit 1
}

# Nothing running changes until the new release is known to be complete.
test -f .env || { echo "::error::$DEPLOY_DIR/.env is missing"; exit 1; }
mkdir -p backups
test -w backups || { echo "::error::$DEPLOY_DIR/backups is not writable"; exit 1; }
incoming() { IMAGE_TAG="$NEW_TAG" docker compose --project-directory . -f "incoming/$COMPOSE_FILE" "$@"; }
incoming config -q
incoming pull --quiet

if [ -n "$PREV_TAG" ]; then
  # .release holds the files of the last release that worked. Hosts from before it existed have only the live ones.
  if [ -d .release ]; then copy_files .release .rollback; else copy_files . .rollback; fi
  compose "$PREV_TAG" up -d --no-recreate --wait --wait-timeout 120 postgres < /dev/null
  SCHEMA="$(schema "$PREV_TAG")"

  echo "closing the site"
  compose "$PREV_TAG" stop caddy server || fail keep
  backup || { echo "::error::the database backup failed"; fail keep; }
fi

if ! { copy_files incoming . && start_closed "$NEW_TAG" && preflight "$NEW_TAG"; }; then
  diagnose
  fail restore
fi

echo "opening the site"
if ! { open_site "$NEW_TAG" && public_healthy; }; then
  diagnose
  # People may have written since it opened, so the database stays. The old server runs only on the schema it knows.
  if [ -n "$PREV_TAG" ] && [ "$(schema "$NEW_TAG")" = "$SCHEMA" ]; then fail keep; fi
  record
  echo "::error::$NEW_TAG passed its checks on the host but not through the public address. It stays up: going back would" \
    "lose what was written since it opened. Backup from before the deploy: ${BACKUP:-none}"
  exit 1
fi

record
find backups -maxdepth 1 -name 'pre-deploy-*.partial' -delete
# The names sort by time.
find backups -maxdepth 1 -name 'pre-deploy-*.dump' | sort -r | tail -n "+$((KEEP_BACKUPS + 1))" | xargs -r rm -f
docker image prune -f
compose "$NEW_TAG" ps
