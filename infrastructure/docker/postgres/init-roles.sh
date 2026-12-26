#!/bin/sh
# Runs once, on first initialisation of the data volume. Creates the three RUNTIME login roles.
# They own nothing, cannot run DDL and do not bypass RLS; migrations run as prudent_owner.
# In deployed environments these roles are created by infrastructure code, not by this script.
set -eu
psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" \
  -v app_pw="$PRUDENT_APP_PASSWORD" -v worker_pw="$PRUDENT_WORKER_PASSWORD" -v auth_pw="$PRUDENT_AUTH_PASSWORD" <<'SQL'
CREATE ROLE prudent_app LOGIN PASSWORD :'app_pw' NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
CREATE ROLE prudent_worker LOGIN PASSWORD :'worker_pw' NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
CREATE ROLE prudent_auth LOGIN PASSWORD :'auth_pw' NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
SQL
