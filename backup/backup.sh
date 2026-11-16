#!/bin/bash
# one copy: a database dump into the local volume (7 days), then the dump, the label photos and the
# Data Protection keys into the encrypted restic repository. RESTIC_REPOSITORY, RESTIC_PASSWORD and the S3 keys
# come from the environment; PG* variables point at the database
set -euo pipefail

: "${RESTIC_REPOSITORY:?}" "${RESTIC_PASSWORD:?}"
export RESTIC_CACHE_DIR=${RESTIC_CACHE_DIR:-/tmp/restic-cache}

log() { echo "$(date -u +%Y-%m-%dT%H:%M:%SZ) $*"; }

stamp=$(date -u +%Y%m%d-%H%M%S)
dump=/backups/nutriflow-$stamp.dump

log "dumping the database"
pg_dump --format=custom --file="$dump.partial"
# a dump that pg_restore cannot list is useless: fail here, not on the day of the disaster
pg_restore --list "$dump.partial" > /dev/null
mv "$dump.partial" "$dump"
# a stable name for restic: the snapshots then always have the same paths, so retention and the parent snapshot work
ln -f "$dump" /backups/latest.dump
find /backups -maxdepth 1 -name 'nutriflow-*.dump' -mtime +7 -delete
find /backups -maxdepth 1 -name '*.partial' -mmin +60 -delete

log "sending to the repository"
# the repository is made once by hand ("run.sh init"). making it here would, after a glitch of the storage that hides
# the config file, write a new config over a healthy repository and lock every copy
if ! restic cat config > /dev/null 2>&1; then
    log "the repository cannot be opened. a new server: docker compose run --rm backup init. otherwise check RESTIC_* and S3_* in .env"
    exit 1
fi
# a snapshot is born "pending" and becomes "nutriflow" only after restic reports full success: restic saves a snapshot
# even when some files could not be read (exit 3), and restore must never pick such an incomplete one. a stray pending
# snapshot of a crashed run is dropped after a day
restic forget --host nutriflow --tag pending --keep-within 1d > /dev/null
report=$(mktemp)
status=0
restic backup --host nutriflow --tag pending --one-file-system --no-scan --json \
    /backups/latest.dump /data/label-photos /data/dp-keys > "$report" || status=$?
snapshot=$(grep -o '"snapshot_id":"[0-9a-f]*"' "$report" | tail -n 1 | cut -d'"' -f4 || true)
rm -f "$report"
if [ "$status" -ne 0 ]; then
    log "restic backup failed with status $status"
    if [ -n "$snapshot" ]; then
        restic forget "$snapshot" > /dev/null || true
    fi
    exit 1
fi
if [ -z "$snapshot" ]; then
    log "restic did not report a snapshot"
    exit 1
fi
restic tag --set nutriflow "$snapshot" > /dev/null
restic forget --host nutriflow --tag nutriflow --group-by host,tags \
    --keep-daily 7 --keep-weekly 4 --prune
# the policy above counts periods that hold a snapshot, so sparse copies could outlive the five weeks the privacy
# policy promises: a hard cap, counted back from the newest snapshot (a stopped backup never empties the repository)
restic forget --host nutriflow --tag nutriflow --group-by host,tags --keep-within 35d --prune
restic check

log "done"
