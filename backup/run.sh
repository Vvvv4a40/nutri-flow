#!/bin/bash
# the backup container: every hour it checks the disk, and once a day after BACKUP_HOUR (UTC) it makes a copy.
# a copy missed because the container was down runs at the next hourly tick instead of waiting for tomorrow
set -u

BACKUP_HOUR=${BACKUP_HOUR:-3}
DISK_ALERT_PERCENT=${DISK_ALERT_PERCENT:-80}
MARKER=/backups/.last-success-day

log() { echo "$(date -u +%Y-%m-%dT%H:%M:%SZ) $*"; }

# a ping to a monitoring service: the plain address means "ok", the address with /fail means "failed";
# a service that gets no ping in time raises the alarm by itself
ping_ok() { [ -n "${1:-}" ] && { curl -fsS -m 15 --retry 3 -o /dev/null --data-raw "${2:-ok}" "$1" || log "ping failed"; }; return 0; }
ping_fail() { [ -n "${1:-}" ] && { curl -fsS -m 15 --retry 3 -o /dev/null --data-raw "${2:-failed}" "${1%/}/fail" || log "ping failed"; }; return 0; }

# returns 1 when the disk is too full or cannot be measured
check_disk() {
    local used
    used=$(df -P /backups | awk 'NR==2 { gsub("%", "", $5); print $5 }') || used=""
    case "$used" in
        '' | *[!0-9]*)
            log "cannot measure the disk"
            ping_fail "${DISK_PING_URL:-}" "cannot measure the disk"
            return 1
            ;;
    esac
    if [ "$used" -ge "$DISK_ALERT_PERCENT" ]; then
        log "disk is ${used}% full (limit ${DISK_ALERT_PERCENT}%)"
        ping_fail "${DISK_PING_URL:-}" "disk ${used}% full"
        return 1
    fi
    log "disk is ${used}% full"
    ping_ok "${DISK_PING_URL:-}" "disk ${used}% full"
    return 0
}

# returns 1 when the copy failed
run_backup() {
    if output=$(backup.sh 2>&1); then
        echo "$output"
        date -u +%F > "$MARKER"
        ping_ok "${BACKUP_PING_URL:-}" "backup ok"
        return 0
    fi
    echo "$output"
    log "backup failed"
    # the last lines carry the reason; restic and pg_dump print no secrets
    ping_fail "${BACKUP_PING_URL:-}" "$(echo "$output" | tail -n 5)"
    return 1
}

trap 'log "stopping"; exit 0' TERM INT

# "run.sh init": creates the encrypted repository in the storage; the bucket must exist already. once per storage
if [ "${1:-}" = "init" ]; then
    exec restic init
fi

# "run.sh once": one pass of the loop that ignores the hour, to try the copy and the alarms by hand.
# the exit status says whether the disk and the copy are both fine, so a script can rely on it
if [ "${1:-}" = "once" ]; then
    status=0
    check_disk || status=1
    run_backup || status=1
    exit "$status"
fi

# the first pass runs at start: a new server makes its first copy at once if the hour has come
while true; do
    touch /tmp/alive
    check_disk || true
    today=$(date -u +%F)
    hour=$((10#$(date -u +%H)))
    last=$(cat "$MARKER" 2>/dev/null || true)
    if [ "$last" != "$today" ] && [ "$hour" -ge "$BACKUP_HOUR" ]; then
        run_backup || true
    fi
    sleep $((3600 - $(date +%s) % 3600)) &
    wait $!
done
