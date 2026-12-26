#!/bin/sh
# Runs once, on first initialisation of the data volume, as the bootstrap superuser. Creates what
# ADR-036 and ADR-037 require of a deployed database: a NON-superuser schema owner that migrations
# run as, the database owned by it, the three runtime login roles, and connections over TLS only.
set -eu
psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname postgres \
  -v owner_pw="$PRUDENT_OWNER_PASSWORD" -v app_pw="$PRUDENT_APP_PASSWORD" \
  -v worker_pw="$PRUDENT_WORKER_PASSWORD" -v auth_pw="$PRUDENT_AUTH_PASSWORD" <<'SQL'
CREATE ROLE prudent_owner LOGIN PASSWORD :'owner_pw' NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
CREATE ROLE prudent_app LOGIN PASSWORD :'app_pw' NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
CREATE ROLE prudent_worker LOGIN PASSWORD :'worker_pw' NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
CREATE ROLE prudent_auth LOGIN PASSWORD :'auth_pw' NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
CREATE DATABASE ark_prudent OWNER prudent_owner;
SQL
psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname ark_prudent \
  -c 'REVOKE CREATE ON SCHEMA public FROM PUBLIC' \
  -c 'ALTER SCHEMA public OWNER TO prudent_owner'
# TLS only, for every role, from anywhere but the container's own socket.
cat > "$PGDATA/pg_hba.conf" <<'HBA'
local   all  all                 scram-sha-256
hostssl all  all  0.0.0.0/0      scram-sha-256
hostssl all  all  ::/0           scram-sha-256
HBA
