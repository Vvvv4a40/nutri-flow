#!/bin/sh
# runs once, on the first start with an empty volume. the API connects as a plain role that owns only its own
# database: a leaked connection string then gives no control over the PostgreSQL cluster
set -e
psql -v ON_ERROR_STOP=1 -v app_password="$APP_DB_PASSWORD" --username "$POSTGRES_USER" --dbname postgres <<'SQL'
CREATE ROLE nutriflow LOGIN PASSWORD :'app_password' NOSUPERUSER NOCREATEDB NOCREATEROLE;
CREATE DATABASE nutriflow OWNER nutriflow ENCODING 'UTF8' TEMPLATE template0 LOCALE 'en_US.utf8';
SQL
