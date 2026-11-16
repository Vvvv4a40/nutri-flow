# the same image as the database, so that pg_dump is never older than the server; restic comes from the Debian repository
FROM postgres:18.6-trixie

RUN apt-get update \
    && apt-get install -y --no-install-recommends restic curl ca-certificates \
    && rm -rf /var/lib/apt/lists/*

COPY run.sh backup.sh restore.sh /usr/local/bin/
RUN chmod 755 /usr/local/bin/run.sh /usr/local/bin/backup.sh /usr/local/bin/restore.sh

ENTRYPOINT ["/usr/local/bin/run.sh"]
