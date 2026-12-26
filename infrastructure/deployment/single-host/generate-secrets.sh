#!/bin/sh
# Writes the deployment's secrets once, into ./secrets (mode 0700), on the host that runs it. Never
# run on a laptop and copied; never committed. Re-running refuses to overwrite.
#   ./generate-secrets.sh <base domain>      e.g. arkprudent.duckdns.org
set -eu
DOMAIN="${1:?usage: generate-secrets.sh <base domain>}"
cd "$(dirname "$0")"
[ -e secrets ] && { echo "secrets/ exists: refusing to overwrite" >&2; exit 1; }
umask 077
mkdir -p secrets/tls secrets/out
# The one-off jobs run as the image's `node` user (uid 1000) and write credentials here.
chown 1000:1000 secrets/out
rand() { openssl rand -base64 48 | tr -d '\n/+=' | cut -c1-48; }

# PostgreSQL TLS: a private CA for this deployment and a server certificate for the host name
# "ark-prudent-postgres", so clients verify both the certificate and the name (sslmode=verify-full).
openssl req -x509 -newkey rsa:3072 -nodes -days 397 -subj "/CN=ark-prudent postgres CA" \
  -keyout secrets/tls/ca.key -out secrets/tls/ca.crt 2>/dev/null
openssl req -newkey rsa:3072 -nodes -subj "/CN=ark-prudent-postgres" \
  -keyout secrets/tls/server.key -out secrets/tls/server.csr 2>/dev/null
printf 'subjectAltName=DNS:ark-prudent-postgres\n' > secrets/tls/san.ext
openssl x509 -req -in secrets/tls/server.csr -CA secrets/tls/ca.crt -CAkey secrets/tls/ca.key \
  -CAcreateserial -days 397 -extfile secrets/tls/san.ext -out secrets/tls/server.crt 2>/dev/null
rm -f secrets/tls/server.csr secrets/tls/san.ext secrets/tls/ca.key
chmod 0644 secrets/tls/ca.crt

PG_SUPER=$(rand); OWNER=$(rand); APP=$(rand); WORKER=$(rand); AUTH=$(rand)
K_ADMIN=$(rand); K_INVESTOR=$(rand); K_INVESTEE=$(rand)
TLS='sslmode=verify-full&sslrootcert=/run/postgres-ca/ca.crt'
cat > secrets/postgres.env <<ENV
POSTGRES_USER=postgres
POSTGRES_PASSWORD=$PG_SUPER
POSTGRES_DB=postgres
PRUDENT_OWNER_PASSWORD=$OWNER
PRUDENT_APP_PASSWORD=$APP
PRUDENT_WORKER_PASSWORD=$WORKER
PRUDENT_AUTH_PASSWORD=$AUTH
ENV
cat > secrets/tools.env <<ENV
APP_ENV=production
MIGRATION_DATABASE_URL=postgresql://prudent_owner:$OWNER@ark-prudent-postgres:5432/ark_prudent?$TLS
PRUDENT_API_URL=http://ark-prudent-api:3100
ADMIN_PORTAL_URL=https://admin.$DOMAIN
INVESTOR_PORTAL_URL=https://investor.$DOMAIN
INVESTEE_PORTAL_URL=https://investee.$DOMAIN
ENV
cat > secrets/api.env <<ENV
APP_ENV=production
PORT=3100
LOG_LEVEL=info
DATABASE_URL=postgresql://prudent_app:$APP@ark-prudent-postgres:5432/ark_prudent?$TLS
AUTH_DATABASE_URL=postgresql://prudent_auth:$AUTH@ark-prudent-postgres:5432/ark_prudent?$TLS
OPENAPI_ENABLED=false
CORS_ORIGINS=https://admin.$DOMAIN,https://investor.$DOMAIN,https://investee.$DOMAIN
AUTH_SECRET=$(rand)
API_PUBLIC_URL=https://api.$DOMAIN
PORTAL_URL_ADMIN=https://admin.$DOMAIN
PORTAL_URL_INVESTOR=https://investor.$DOMAIN
PORTAL_URL_INVESTEE=https://investee.$DOMAIN
PORTAL_KEYS=$K_ADMIN,$K_INVESTOR,$K_INVESTEE
EVIDENCE_STORAGE=s3
ENV
cat > secrets/worker.env <<ENV
APP_ENV=production
LOG_LEVEL=info
DATABASE_URL=postgresql://prudent_worker:$WORKER@ark-prudent-postgres:5432/ark_prudent?$TLS
MARKET_DATA_MODE=live
ENV
for p in admin:$K_ADMIN investor:$K_INVESTOR investee:$K_INVESTEE; do
  name=${p%%:*}; key=${p#*:}
  printf 'APP_ENV=production\nPRUDENT_API_URL=http://ark-prudent-api:3100\nPORTAL_KEY=%s\nPORTAL_SESSION_SECRET=%s\nNEXT_TELEMETRY_DISABLED=1\n' \
    "$key" "$(rand)" > "secrets/$name.env"
done
echo "wrote secrets/ for $DOMAIN. Still to add by hand: the S3_* settings (api.env), SMTP_URL and"
echo "MAIL_FROM (worker.env), and the audit seal key pair (worker.env / api.env): see README.md."
