# Application boundaries

Each application can be built, configured, deployed, scaled and rolled back **on its own**. Sharing the repository is a development convenience; it does not couple the runtime.

## Per-application contract

|               | prudent-platform                             | prudent-worker                                     | prudent-admin-portal                     | investor-portal                     | investee-portal                     |
| ------------- | -------------------------------------------- | -------------------------------------------------- | ---------------------------------------- | ----------------------------------- | ----------------------------------- |
| Kind          | NestJS HTTP app                              | NestJS application context (no port)               | Next.js                                  | Next.js                             | Next.js                             |
| Entry         | `src/main.ts`                                | `src/main.ts`                                      | `app/`                                   | `app/`                              | `app/`                              |
| Dev command   | `pnpm --filter prudent-platform dev`         | `pnpm --filter prudent-worker dev`                 | `pnpm --filter prudent-admin-portal dev` | `pnpm --filter investor-portal dev` | `pnpm --filter investee-portal dev` |
| Dev port      | 3100                                         | —                                                  | 3101                                     | 3102                                | 3103                                |
| Env file      | `apps/prudent-platform/.env`                 | `apps/prudent-worker/.env`                         | `apps/prudent-admin-portal/.env.local`   | `apps/investor-portal/.env.local`   | `apps/investee-portal/.env.local`   |
| Env schema    | `src/config/config.ts`                       | `src/config.ts`                                    | `lib/env.ts`                             | `lib/env.ts`                        | `lib/env.ts`                        |
| Build output  | `dist/`                                      | `dist/`                                            | `.next/standalone`                       | `.next/standalone`                  | `.next/standalone`                  |
| Health        | `GET /health/live`, `GET /health/ready` (DB) | heartbeat file plus `node dist/healthcheck.js`     | `GET /api/health`                        | `GET /api/health`                   | `GET /api/health`                   |
| Shutdown      | SIGTERM: close, exit 0                       | SIGTERM: drain batch (bounded), close pool, exit 0 | Next default                             | Next default                        | Next default                        |
| Database role | `prudent_app` (RLS)                          | `prudent_worker`                                   | none                                     | none                                | none                                |
| Talks to      | PostgreSQL                                   | PostgreSQL                                         | prudent-platform (server-side)           | prudent-platform                    | prudent-platform                    |

## Rules

1. **An app never imports another app.** Code is shared through `packages/*`. Enforced by the `no-app-to-app` rule (proven by injection).
2. **The worker is not an API.** It exposes no port. Its liveness is a heartbeat file, so a wedged loop is detected even when the process is alive.
3. **The backend never depends on frontend packages** (`ui`, `api-client`, React, Next). Enforced by `backend-not-frontend`.
4. **Portals reach data only through `prudent-platform`.** They have no database credentials. They call the API from the server: `PRUDENT_API_URL` is not `NEXT_PUBLIC_`, so the browser never learns the API's internal address.
5. **One build, many environments.** Portal pages are dynamic and read env at request time. The API and worker validate env at boot. The same artefact is promoted from staging to production.
6. **Each app owns its env.** Nothing reads another app's `.env`. The root `.env` is only for docker compose, migrations and the test suites.

## What is shared, and why

| Package                          | Consumers                                              | Responsibility                                                                                                           | Why shared                                                                                                 |
| -------------------------------- | ------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------- |
| `@ark-prudent/contracts`         | platform, worker, database, api-client, portals, tests | Health, response envelope and error catalogue, auth and monitoring contracts, event envelope, canonical JSON and digests | The API, worker, portals and (later) SDKs must agree byte-for-byte                                         |
| `@ark-prudent/validation`        | platform, worker, 3 portals                            | Env parsing that never echoes values, `APP_ENV` allowlist, field schemas                                                 | Same boot-time rules in five apps                                                                          |
| `@ark-prudent/auth`              | platform (portals later)                               | JOSE token verification into a branded `ActorContext`, roles, audiences                                                  | Verification must not be re-implemented per app. **One consumer today** (ADR-018 decides the portals' use) |
| `@ark-prudent/database`          | platform, worker, integration and e2e tests            | Prisma schema, migrations, tenant transactions, outbox, inbox, idempotency, audit trail                                  | Without it the worker would import the API's internals (ADR-006)                                           |
| `@ark-prudent/api-client`        | 3 portals                                              | Typed fetch with correlation id, deadline, envelope parsing and contract validation                                      | One client, not three                                                                                      |
| `@ark-prudent/ui`                | 3 portals                                              | Portal shell, card, status pill (a text label, never colour alone)                                                       | One look across three apps                                                                                 |
| `@ark-prudent/typescript-config` | all                                                    | `base`, `node-library`, `nestjs`, `react-library` and `nextjs` presets                                                   | —                                                                                                          |
| `@ark-prudent/eslint-config`     | all                                                    | `node` (type-aware) and `next` configs                                                                                   | —                                                                                                          |
