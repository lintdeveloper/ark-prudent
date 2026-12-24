# Deployment

Each application produces its own artefact and is deployed on its own. **Hosting targets are not decided** (decision ADR-019), so nothing here provisions infrastructure.

| App                                                    | Artefact                                                  | How it is built                                                                               | Runtime contract                                                                                                                                                                  |
| ------------------------------------------------------ | --------------------------------------------------------- | --------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| prudent-platform                                       | Container                                                 | `docker build -f infrastructure/docker/Dockerfile.backend --build-arg APP=prudent-platform .` | Listens on `PORT`. `GET /health/live` (liveness), `GET /health/ready` (readiness). SIGTERM drains and exits 0. Non-root                                                           |
| prudent-worker                                         | Container                                                 | same, with `APP=prudent-worker`                                                               | No port. Healthcheck `node dist/healthcheck.js` (heartbeat freshness). SIGTERM drains the in-flight batch and exits 0. Run 1..n replicas (`SKIP LOCKED` makes them safe together) |
| prudent-admin-portal, investor-portal, investee-portal | Container (Next.js standalone), or a managed Next.js host | `docker build -f infrastructure/docker/Dockerfile.portal --build-arg APP=<portal> .`          | Listens on 3000 in the image. `GET /api/health`. Needs `APP_ENV` and `PRUDENT_API_URL` at runtime                                                                                 |

## Before a first deployed environment

These are prerequisites, not options:

1. **Migrations** run as a one-off job with the owner credential (`pnpm db:migrate`) **before** new app versions start. The apps never hold the owner credential.
2. **Runtime roles** `prudent_app` and `prudent_worker` are created by infrastructure code with login passwords from a secret manager. Locally, `infrastructure/docker/postgres/init-roles.sh` does this.
3. **Secrets** come from a secret manager, never `.env` files.
4. `APP_ENV=staging|production` requires `AUTH_ISSUER` and `AUTH_JWKS_URL`. The API refuses to boot without them.
5. **Data residency.** Confirm the database region before production data arrives.
