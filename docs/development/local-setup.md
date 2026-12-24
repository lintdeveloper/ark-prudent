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

# 3. PostgreSQL 17 (digest-pinned), on 127.0.0.1:5434. The first start creates the prudent_app and
#    prudent_worker login roles from the passwords in .env.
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
| `MIGRATION_DATABASE_URL`  | for migrations and tests | Owner URL. Used **only** by migrations and test fixtures |
| `DATABASE_URL`            | for tests                | `prudent_app` URL                                        |
| `WORKER_DATABASE_URL`     | for tests                | `prudent_worker` URL                                     |

### `apps/prudent-platform/.env`

| Variable                       | Required                      | Default         | Notes                                                                                                         |
| ------------------------------ | ----------------------------- | --------------- | ------------------------------------------------------------------------------------------------------------- |
| `APP_ENV`                      | **yes**                       | none, by design | `development` · `test` · `staging` · `production`                                                             |
| `PORT`                         | **yes**                       | —               | 3100 locally                                                                                                  |
| `DATABASE_URL`                 | **yes**                       | —               | Must be the `prudent_app` role, never the owner                                                               |
| `LOG_LEVEL`                    | no                            | `info`          |                                                                                                               |
| `DB_POOL_MAX`                  | no                            | 10              |                                                                                                               |
| `OPENAPI_ENABLED`              | no                            | `false`         | Literal `true`/`false`. Refused in production                                                                 |
| `CORS_ORIGINS`                 | no                            | none            | Comma-separated portal origins                                                                                |
| `AUTH_ISSUER`, `AUTH_JWKS_URL` | **in staging and production** | —               | Set both or neither. Without them every protected route answers 401                                           |
| `DEV_AUTH_ENABLED`             | no                            | `false`         | Development token issuer. `true` only in development/test, and never with `AUTH_ISSUER` (boot refuses either) |

### `apps/prudent-worker/.env`

| Variable                  | Required                        | Default                         |
| ------------------------- | ------------------------------- | ------------------------------- |
| `APP_ENV`                 | **yes**                         | —                               |
| `DATABASE_URL`            | **yes** (`prudent_worker` role) | —                               |
| `OUTBOX_POLL_INTERVAL_MS` | no                              | 1000                            |
| `OUTBOX_BATCH_SIZE`       | no                              | 50                              |
| `OUTBOX_LEASE_MS`         | no                              | 30000                           |
| `OUTBOX_MAX_ATTEMPTS`     | no                              | 8                               |
| `SHUTDOWN_GRACE_MS`       | no                              | 20000                           |
| `WORKER_ID`               | no                              | `hostname:pid`                  |
| `WORKER_HEARTBEAT_FILE`   | no                              | `/tmp/prudent-worker.heartbeat` |

### `apps/<portal>/.env.local`

| Variable                  | Required    | Notes                                                   |
| ------------------------- | ----------- | ------------------------------------------------------- |
| `APP_ENV`                 | **yes**     | Shown as a badge in every environment except production |
| `PRUDENT_API_URL`         | **yes**     | Server-side only; never exposed to the browser          |
| `NEXT_TELEMETRY_DISABLED` | recommended | `1`                                                     |

A configuration error stops the process at boot and names the **key** and the rule it broke. It never prints the value, because these files hold credentials.

## Calling protected routes locally

Until an identity provider is chosen (ADR-013), use the development token issuer (`DEV_AUTH_ENABLED=true` in `apps/prudent-platform/.env`):

```bash
# Every field is optional. Roles: prudent_admin, prudent_analyst, prudent_verifier, investor, investee.
# actorKind: user (default) or service. The default is a prudent_admin user.
TOKEN=$(curl -s -X POST localhost:3100/dev/auth/token -H 'content-type: application/json' \
  -d '{"externalId":"ada","roles":["investor"],"tenantId":"0193f1a2-0000-7000-8000-000000000001"}' \
  | node -pe 'JSON.parse(require("fs").readFileSync(0)).accessToken')

curl -s localhost:3100/v1/identity/me -H "authorization: Bearer $TOKEN"
```

Tokens stop working when the API restarts (including a `--watch` reload after a code edit): the signing key exists only in that process's memory. Mint a new one.

In Swagger (`/docs`), call `POST /dev/auth/token`, then paste `accessToken` into **Authorize**.

## Sample data

```bash
pnpm db:seed     # development/test only; idempotent; loads the assessment's book into the dev tenant
```

Then mint a token for a seeded user's external id with the dev issuer (`DEV_AUTH_ENABLED=true`). The token's role must match the user's membership role:

| External id                                            | Role                                                   | Organization                                          |
| ------------------------------------------------------ | ------------------------------------------------------ | ----------------------------------------------------- |
| `prudent-admin`, `prudent-analyst`, `prudent-verifier` | `prudent_admin`, `prudent_analyst`, `prudent_verifier` | Prudent Monitoring                                    |
| `investor-a`, `investor-b`                             | `investor`                                             | Investor A, Investor B                                |
| `alpha-user`, `horizon-user`, `meridian-user`          | `investee`                                             | Alpha Commodities, Horizon Trading, Meridian Minerals |

```bash
TOKEN=$(curl -s -X POST localhost:3100/dev/auth/token -H 'content-type: application/json' \
  -d '{"externalId":"investor-a","roles":["investor"]}' | node -pe 'JSON.parse(require("fs").readFileSync(0)).accessToken')
curl -s localhost:3100/v1/portfolio/exposure -H "authorization: Bearer $TOKEN"
```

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
