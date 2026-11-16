#!/bin/bash
# restores the newest copy onto a new server: the database, the label photos and the Data Protection keys.
# the API must not be running; run it once on an empty database. docker compose --profile restore run --rm restore
set -euo pipefail

: "${RESTIC_REPOSITORY:?}" "${RESTIC_PASSWORD:?}"
export RESTIC_CACHE_DIR=${RESTIC_CACHE_DIR:-/tmp/restic-cache}
# the user of the API container (the aspnet image uses 1654)
APP_UID=${APP_UID:-1654}

log() { echo "$(date -u +%Y-%m-%dT%H:%M:%SZ) $*"; }

# any error here stops the script (set -e): a failed probe must never look like an empty database
has_users_table=$(psql -tA -c "SELECT to_regclass('public.\"Users\"') IS NOT NULL")
users=0
if [ "$has_users_table" = "t" ]; then
    users=$(psql -tA -c 'SELECT count(*) FROM "Users"')
fi
if [ "$users" != "0" ] && [ "${RESTORE_OVERWRITE:-}" != "yes" ]; then
    echo "the database already has $users users; restoring would replace them." >&2
    echo "to do it anyway: docker compose --profile restore run --rm -e RESTORE_OVERWRITE=yes restore" >&2
    exit 1
fi

log "snapshots in the repository:"
restic snapshots --host nutriflow --tag nutriflow --latest 3

log "restoring files"
restic restore latest --host nutriflow --tag nutriflow --target / \
    --include /backups/latest.dump --include /data/label-photos --include /data/dp-keys
chown -R "$APP_UID:$APP_UID" /data/label-photos /data/dp-keys

log "restoring the database"
pg_restore --clean --if-exists --no-owner --no-privileges --single-transaction --exit-on-error \
    --dbname="$PGDATABASE" /backups/latest.dump

echo
log "restored:"
psql -tA <<'SQL'
SELECT (SELECT count(*) FROM "Users") || ' users, ' ||
       (SELECT count(*) FROM "MealEntries") || ' meal entries, ' ||
       (SELECT count(*) FROM "UserAiKeys") || ' personal Groq keys';
SQL
echo "$(find /data/label-photos -type f | wc -l) label photos, $(find /data/dp-keys -type f | wc -l) Data Protection key files"
echo "next: docker compose up -d"
