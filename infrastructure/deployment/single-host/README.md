# Single-host deployment (the assessment demo)

The whole system on one Linux host that already runs Traefik with a Let's Encrypt resolver named
`letsencrypt` and entry points `http` and `https`. ADR-019 (hosting targets) is still open: this is
the demo deployment, sized for a review, not a production topology.

| Route                       | Service                       |
| --------------------------- | ----------------------------- |
| `https://api.<domain>`      | prudent-platform              |
| `https://admin.<domain>`    | prudent-admin-portal          |
| `https://investor.<domain>` | investor-portal               |
| `https://investee.<domain>` | investee-portal               |
| none                        | prudent-worker, PostgreSQL 17 |

What it keeps from ADR-036 and ADR-037:

- PostgreSQL publishes no port, accepts **only TLS** (`hostssl`, TLS 1.2+), and every client
  verifies its certificate and name (`sslmode=verify-full`) against a CA made for this deployment.
- Migrations run as `prudent_owner`, which is **not** a superuser; the superuser exists only to
  bootstrap the database once. The API, worker and auth each use their own runtime role.
- PostgreSQL is on a network with no internet route and publishes no port.
- **Not isolated:** the API and the portals join the proxy's network, an ordinary bridge with a
  route out that other stacks on the host share. A compromised API could reach the internet, and
  another stack could reach its port without passing through Traefik. A dedicated proxy would close
  this; on a shared host it is the accepted cost.
- Secrets are generated **on the host**, into a directory outside the source tree (mode 0700), and
  never leave it. `.dockerignore` keeps them out of every build context and image.
- HSTS at the edge, HTTP redirected to HTTPS.

## First deployment

Paths are on the host. Every `docker compose` command needs these three variables, so export them
first and pass them through `sudo -E`:

```bash
export DOMAIN=arkprudent.duckdns.org       # the base domain
export PROXY_NETWORK=coolify               # the proxy's Docker network
export SECRETS_DIR=/opt/ark-prudent/secrets   # OUTSIDE src/, which an update replaces
cd /opt/ark-prudent/src
# 1. Images, built on the host (one at a time: a Next.js build is the memory peak).
for app in prudent-platform prudent-worker; do
  sudo docker build -f infrastructure/docker/Dockerfile.backend --build-arg APP=$app -t ark-prudent/$app .
done
for app in prudent-admin-portal investor-portal investee-portal; do
  sudo docker build -f infrastructure/docker/Dockerfile.portal --build-arg APP=$app -t ark-prudent/$app .
done
sudo docker build -f infrastructure/docker/Dockerfile.tools -t ark-prudent/tools .

# 2. Secrets, once.
cd infrastructure/deployment/single-host
sudo ./generate-secrets.sh "$DOMAIN" "$SECRETS_DIR"
```

3. **Add by hand** to the files in `$SECRETS_DIR` (as root; never echo them):
   - `api.env`: `S3_ENDPOINT`, `S3_BUCKET`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY` (the R2
     bucket, ADR-032).
   - `worker.env`: `SMTP_URL` (`smtps://…:465`) and `MAIL_FROM`.
   - The audit seal key pair (ADR-039): run
     `sudo -E docker compose run --rm --no-deps tools node packages/database/dist/cli/audit-seal-key.js /out/seal.key`,
     put the file's contents in `worker.env` as `AUDIT_SEAL_PRIVATE_KEY`, the printed public key in
     `api.env` as `AUDIT_SEAL_PUBLIC_KEYS`, then delete `$SECRETS_DIR/out/seal.key`.

```bash
# 4. Database, migrations (as the owner), the demo tenant.
sudo -E docker compose up -d postgres
sudo -E docker compose run --rm tools pnpm db:migrate
sudo -E docker compose run --rm tools pnpm --filter @ark-prudent/database db:seed -- --deployed-demo
sudo -E docker compose run --rm tools pnpm --filter @ark-prudent/database demo:credentials -- --out /out/demo-credentials.txt

# 5. The applications.
sudo -E docker compose up -d api worker admin investor investee

# 6. The demo's monitoring history, through the API, as each demo account.
sudo -E docker compose run --rm tools pnpm db:story -- --deployed-demo --credentials /out/demo-credentials.txt
```

`$SECRETS_DIR/out/demo-credentials.txt` holds the demo passwords: it goes into the submission form and
nowhere else.

## Checks

```bash
curl -fsS https://api.$DOMAIN/health/ready         # both database connections over TLS 1.2+
node scripts/check-hsts.mjs https://api.$DOMAIN https://admin.$DOMAIN https://investor.$DOMAIN https://investee.$DOMAIN
sudo -E docker compose ps                           # every service healthy
```

The host's clock is kept by the host (`timedatectl` shows `System clock synchronized: yes`): audit
timestamps, session expiry and seal times depend on it (ARK-43).

## Telemetry (optional, off by default)

The API and the worker send no traces or metrics unless `OTEL_EXPORTER_OTLP_ENDPOINT` is set
(ADR-017). No telemetry backend is approved, so the demo runs with it unset. To point both at a
collector that speaks OTLP over HTTP, add to `$SECRETS_DIR/api.env` and `$SECRETS_DIR/worker.env`:

```bash
OTEL_EXPORTER_OTLP_ENDPOINT=https://otel.example.net   # https: plain http is refused here
OTEL_EXPORTER_OTLP_HEADERS=authorization=Bearer <collector key>   # a secret; never in the URL
```

then `sudo -E docker compose up -d api worker`. Both reach the collector over their existing route
out (the API through the proxy network, the worker through `egress`). What is exported is listed in
ADR-017: route templates, statuses, timings and SQL without values, never bodies, addresses or
tokens. A collector that is down delays no request: each failed export writes one `telemetry:`
line to stderr, and a stop waits at most 3 s more to flush (inside the 35 s `stop_grace_period`).

## Updating

Replace `src/` with the new source (the secrets are outside it), rebuild the images that changed,
run the migrations, then `sudo -E docker compose up -d`. Migrations run before the new versions
start.

## Removing it

`sudo -E docker compose down -v` stops everything and **deletes the database**; then remove
`/opt/ark-prudent`, secrets included. Nothing else on the host is touched: the stack shares only the proxy network.
