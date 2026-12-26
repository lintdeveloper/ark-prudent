# Local setup

## Prerequisites

| Tool    | Version                   | Note                                          |
| ------- | ------------------------- | --------------------------------------------- |
| Node.js | 24 (`.nvmrc`)             | `engine-strict` is on                         |
| pnpm    | 11.1.1 (`packageManager`) | `corepack enable` installs the pinned version |
| Docker  | with Compose v2           | Only for PostgreSQL                           |

## First run

```bash
# 1. Install. pnpm 11 blocks install scripts by default; pnpm-workspace.yaml allowlists Prisma and esbuild.
pnpm install

# 2. Environment. There is one root file (compose, migrations, test suites) and one per application.
cp .env.example .env
cp apps/prudent-platform/.env.example apps/prudent-platform/.env
cp apps/prudent-worker/.env.example apps/prudent-worker/.env
for p in prudent-admin-portal investor-portal investee-portal; do cp apps/$p/.env.example apps/$p/.env.local; done
# Replace the change-me passwords in .env AND in the DATABASE_URLs of the app env files (they must match).

# 3. PostgreSQL 17 (digest-pinned), on 127.0.0.1:5434. The first start creates the prudent_app,
#    prudent_worker and prudent_auth login roles from the passwords in .env.
#    An EXISTING volume, created before S1/session-21, has no prudent_auth login: create it once
#    (the migrations create it NOLOGIN if it is missing; this gives it a login):
#      psql "$MIGRATION_DATABASE_URL" -c "ALTER ROLE prudent_auth LOGIN PASSWORD '<PRUDENT_AUTH_PASSWORD>'"
#    or, before migrating: CREATE ROLE prudent_auth LOGIN PASSWORD '<…>' NOSUPERUSER NOBYPASSRLS;
pnpm infra:up

# 4. Migrations, run as the schema owner (MIGRATION_DATABASE_URL).
pnpm db:migrate

# 5. Build once (generates the Prisma client and compiles the packages the apps import).
pnpm build

# 6. Run everything at once:
pnpm dev
```

## Running one service at a time

Open one terminal per service you want. Each command builds the shared packages that service needs, then starts **only** that service with hot reload. Stop it with Ctrl+C.

| Service                 | Command             | Where                                                           | Needs                          |
| ----------------------- | ------------------- | --------------------------------------------------------------- | ------------------------------ |
| API (prudent-platform)  | `pnpm dev:api`      | http://localhost:3100/health/ready · http://localhost:3100/docs | Postgres (`pnpm infra:up`)     |
| Worker (prudent-worker) | `pnpm dev:worker`   | no web page; logs `outbox relay started`                        | Postgres                       |
| Admin portal            | `pnpm dev:admin`    | http://localhost:3101                                           | the API, to show "Operational" |
| Investor portal         | `pnpm dev:investor` | http://localhost:3102                                           | the API                        |
| Investee portal         | `pnpm dev:investee` | http://localhost:3103                                           | the API                        |

A portal started without the API still loads, and shows the platform as unreachable. That is the portal reporting correctly, not a fault.

`pnpm --filter <app> dev` also works, but it does **not** build the shared packages first, so use it only after a `pnpm build`.

**Port 5434** is used because 5432 and 5433 are commonly taken by other local Postgres instances. Change `POSTGRES_PORT` and the URLs together.

## Environment variables

### Root `.env` (compose, migrations, tests)

| Variable                  | Required                 | Purpose                                                  |
| ------------------------- | ------------------------ | -------------------------------------------------------- |
| `POSTGRES_PORT`           | no (5434)                | Host port for PostgreSQL                                 |
| `POSTGRES_OWNER_PASSWORD` | **yes**                  | Schema owner. Compose refuses to start without it        |
| `PRUDENT_APP_PASSWORD`    | **yes**                  | `prudent_app` login (API runtime)                        |
| `PRUDENT_WORKER_PASSWORD` | **yes**                  | `prudent_worker` login (worker runtime)                  |
| `PRUDENT_AUTH_PASSWORD`   | **yes**                  | `prudent_auth` login (Better Auth only, ADR-036)         |
| `MIGRATION_DATABASE_URL`  | for migrations and tests | Owner URL. Used **only** by migrations and test fixtures |
| `DATABASE_URL`            | for tests                | `prudent_app` URL                                        |
| `WORKER_DATABASE_URL`     | for tests                | `prudent_worker` URL                                     |
| `AUTH_DATABASE_URL`       | for tests                | `prudent_auth` URL                                       |

### `apps/prudent-platform/.env`

| Variable                                       | Required                                          | Default                                   | Notes                                                                                                                                                             |
| ---------------------------------------------- | ------------------------------------------------- | ----------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `APP_ENV`                                      | **yes**                                           | none, by design                           | `development` · `test` · `staging` · `production`                                                                                                                 |
| `PORT`                                         | **yes**                                           | —                                         | 3100 locally                                                                                                                                                      |
| `DATABASE_URL`                                 | **yes**                                           | —                                         | Must be the `prudent_app` role, never the owner. Staging and production: `sslmode=verify-full` (ADR-037)                                                          |
| `AUTH_DATABASE_URL`                            | **yes**                                           | —                                         | The `prudent_auth` role, used only by Better Auth (ADR-036). Refused if it is the same role as `DATABASE_URL`; verify-full deployed                               |
| `LOG_LEVEL`                                    | no                                                | `info`                                    |                                                                                                                                                                   |
| `DB_POOL_MAX`                                  | no                                                | 10                                        |                                                                                                                                                                   |
| `OPENAPI_ENABLED`                              | no                                                | `false`                                   | Literal `true`/`false`. Refused in production                                                                                                                     |
| `EVIDENCE_DIR`                                 | no                                                | `var/evidence`                            | Where evidence files are kept, relative to the API's working directory. Development and test only: staging and production require `EVIDENCE_STORAGE=s3` (ADR-037) |
| `CORS_ORIGINS`                                 | no                                                | none                                      | Comma-separated portal origins; each https in staging and production                                                                                              |
| `AUTH_SECRET`                                  | **yes**                                           | —                                         | At least 32 characters. Signs session tokens (ADR-013). Generate one: `openssl rand -base64 48`                                                                   |
| `API_PUBLIC_URL`                               | no                                                | `http://localhost:3100`                   | Better Auth's base URL                                                                                                                                            |
| `PORTAL_URL_ADMIN` / `_INVESTOR` / `_INVESTEE` | no (https **required** in staging and production) | `http://localhost:3101` / `3102` / `3103` | Where invitation and reset links point; never taken from the request                                                                                              |
| `PORTAL_KEYS`                                  | **in staging and production**                     | —                                         | Comma-separated, each ≥ 32 characters. A request carrying one as `x-portal-key` may set `x-forwarded-for`                                                         |
| `SESSION_IDLE_MINUTES`                         | no                                                | 30                                        | Sliding expiry                                                                                                                                                    |
| `SESSION_ABSOLUTE_HOURS`                       | no                                                | 8                                         | Sessions older than this are refused and deleted                                                                                                                  |
| `AUTH_RATE_LIMIT_PER_IP`                       | no                                                | 30                                        | Requests per IP per minute on each public auth route (the per-account sign-in limit is fixed at 10 per 15 minutes)                                                |

### `apps/prudent-worker/.env`

| Variable                       | Required                        | Default                                                                                                              |
| ------------------------------ | ------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| `APP_ENV`                      | **yes**                         | —                                                                                                                    |
| `DATABASE_URL`                 | **yes** (`prudent_worker` role) | —; `sslmode=verify-full` in staging and production (ADR-037)                                                         |
| `OUTBOX_POLL_INTERVAL_MS`      | no                              | 1000                                                                                                                 |
| `OUTBOX_BATCH_SIZE`            | no                              | 50                                                                                                                   |
| `OUTBOX_LEASE_MS`              | no                              | 30000                                                                                                                |
| `OUTBOX_MAX_ATTEMPTS`          | no                              | 8                                                                                                                    |
| `SHUTDOWN_GRACE_MS`            | no                              | 20000                                                                                                                |
| `WORKER_ID`                    | no                              | `hostname:pid`                                                                                                       |
| `WORKER_HEARTBEAT_FILE`        | no                              | `/tmp/prudent-worker.heartbeat`                                                                                      |
| `MARKET_DATA_MODE`             | no                              | `live`; `snapshot` = recorded responses only, no network; `off`                                                      |
| `MARKET_POLL_INTERVAL_MS`      | no                              | 900000 (15 min); each series is fetched by its own cadence                                                           |
| `SMTP_URL`                     | **in staging and production**   | `smtp://127.0.0.1:1025` (Mailpit) in development and test. Deployed: `smtps://`, or `smtp://` with `requireTLS=true` |
| `RATE_LIMIT_SWEEP_INTERVAL_MS` | no                              | 600000 (10 min); `0` turns the sweep off (ADR-036)                                                                   |
| `RATE_LIMIT_SWEEP_BATCH`       | no                              | 1000 per batch (max 5000), at most 10 batches a run                                                                  |
| `MAIL_FROM`                    | no                              | `Ark Prudent <no-reply@demo.arkprudent.app>`                                                                         |

### `apps/<portal>/.env.local`

| Variable                  | Required                         | Notes                                                                                                     |
| ------------------------- | -------------------------------- | --------------------------------------------------------------------------------------------------------- |
| `APP_ENV`                 | **yes**                          | Shown as a badge in every environment except production                                                   |
| `PRUDENT_API_URL`         | **yes**                          | Server-side only; never exposed to the browser                                                            |
| `PORTAL_SESSION_SECRET`   | **outside development and test** | Seals this portal's session cookie; its own value per portal, ≥ 32 characters (`openssl rand -base64 48`) |
| `PORTAL_KEY`              | **outside development and test** | One of the API's `PORTAL_KEYS`, so the API rate-limits each end user rather than the portal server        |
| `NEXT_TELEMETRY_DISABLED` | recommended                      | `1`                                                                                                       |

A configuration error stops the process at boot and names the **key** and the rule it broke. It never prints the value, because these files hold credentials.

## Signing in locally

Accounts exist only through invitations or the seed; there is no sign-up and no development token.

```bash
# root .env: SEED_PASSWORD (≥ 12 characters, never committed); SEED_EMAIL_DOMAIN is optional
pnpm db:seed     # development/test only; idempotent; loads the assessment's book and eight logins
pnpm db:story    # with the API running: their monitoring history, written through the API (ADR-018 §4)
```

`db:story` signs in as the seeded people and drafts, returns, publishes and amends reports, raises
and acknowledges alerts, and records recommendations and milestones, so every portal has something
in every state to open. It reads what is there before each step, so running it again changes
nothing, and a run that stopped halfway finishes the history. It talks to `PRUDENT_API_URL`
(default `http://localhost:3100`).

| Sign-in email (`SEED_EMAIL_DOMAIN`, default `demo.arkprudent.app`) | Role                                                   | Organization                                          |
| ------------------------------------------------------------------ | ------------------------------------------------------ | ----------------------------------------------------- |
| `admin@…`, `analyst@…`, `verifier@…`                               | `prudent_admin`, `prudent_analyst`, `prudent_verifier` | Prudent Monitoring                                    |
| `investor.a@…`, `investor.b@…`                                     | `investor`                                             | Investor A, Investor B                                |
| `alpha@…`, `horizon@…`, `meridian@…`                               | `investee`                                             | Alpha Commodities, Horizon Trading, Meridian Minerals |

```bash
TOKEN=$(curl -s -X POST localhost:3100/v1/auth/sign-in -H 'content-type: application/json' \
  -d "{\"email\":\"investor.a@demo.arkprudent.app\",\"password\":\"$SEED_PASSWORD\"}" \
  | node -pe 'JSON.parse(require("fs").readFileSync(0)).data.token')

curl -s localhost:3100/v1/me -H "authorization: Bearer $TOKEN"
curl -s localhost:3100/v1/portfolio/exposure -H "authorization: Bearer $TOKEN"
```

A session ends after 30 idle minutes or 8 hours, or at `POST /v1/auth/sign-out`. In Swagger (`/docs`),
call `POST /v1/auth/sign-in`, then paste `data.token` into **Authorize**.

### Demo credentials for a deployed tenant (ARK-32)

`SEED_PASSWORD` is one password for every account: fine on your machine, wrong for the accounts a
reviewer is given. Against a deployed database, give each its own:

```bash
# root .env (or the host): MIGRATION_DATABASE_URL, SEED_TENANT_ID; optionally the portal URLs
pnpm db:seed -- --deployed-demo           # once: the sample book, accounts unable to sign in yet
pnpm demo:credentials                     # writes ./demo-credentials.txt, mode 0600, git-ignored
pnpm demo:credentials -- --force          # replace it; the passwords in the old file stop working

ADMIN_PORTAL_URL=… INVESTOR_PORTAL_URL=… INVESTEE_PORTAL_URL=… pnpm demo:check
```

- Every sample account gets its own 27-character password and its sessions end. One transaction
  covers every account, so they all change or none does. The file is written inside it, so a
  failed write changes nothing. Passwords are never printed.
- `db:seed` seeds development and test freely. Any other `APP_ENV` needs `--deployed-demo`, and
  then refuses `SEED_PASSWORD`, so no shared password ever reaches a deployed tenant.
- It refuses a tenant without the sample accounts; it creates no accounts on a deployed database.
- If the file cannot be put in place after the passwords changed, the command fails and names the
  temporary copy it kept, the only record of the passwords now in force.
- `demo:check` signs every account in through the portals' own forms. It passes only if each
  account reaches its dashboard on its own portal and is refused on the other two, and if Investor
  A and Investor B both see transactions, none in common.
- The file goes into the submission form and nowhere else.

### Email (invitations and password reset)

`pnpm infra:up` also starts **Mailpit**. Run the worker (`pnpm dev:worker`) and
every email it sends appears at http://localhost:8025. The API only queues the email in the outbox; if
the worker is not running, nothing is sent.

## Tests

```bash
pnpm test               # unit tests (no infrastructure)
pnpm test:integration   # needs infra:up + db:migrate (real PostgreSQL, each runtime role's real privileges)
pnpm test:e2e           # needs the above + pnpm build (runs the BUILT apps as processes)
```

A missing database or build makes these suites **fail with instructions**. They never skip, because a skipped suite reads as green.

## Reset

```bash
pnpm infra:down              # stop and keep data
docker compose down -v       # stop and DELETE the local database volume
```

The audit and repayment tables refuse `TRUNCATE` and `DELETE` even for the owner, by design. Wiping them therefore means deleting the volume.
