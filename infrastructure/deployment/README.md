# Deployment

Each application produces its own artefact and is deployed on its own. **The production hosting target is not decided** (ADR-019). The assessment demo runs on one host: see [single-host/README.md](single-host/README.md).

| App                                                    | Artefact                                                  | How it is built                                                                               | Runtime contract                                                                                                                                                                  |
| ------------------------------------------------------ | --------------------------------------------------------- | --------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| prudent-platform                                       | Container                                                 | `docker build -f infrastructure/docker/Dockerfile.backend --build-arg APP=prudent-platform .` | Listens on `PORT`. `GET /health/live` (liveness), `GET /health/ready` (readiness). SIGTERM drains and exits 0. Non-root                                                           |
| prudent-worker                                         | Container                                                 | same, with `APP=prudent-worker`                                                               | No port. Healthcheck `node dist/healthcheck.js` (heartbeat freshness). SIGTERM drains the in-flight batch and exits 0. Run 1..n replicas (`SKIP LOCKED` makes them safe together) |
| prudent-admin-portal, investor-portal, investee-portal | Container (Next.js standalone), or a managed Next.js host | `docker build -f infrastructure/docker/Dockerfile.portal --build-arg APP=<portal> .`          | Listens on 3000 in the image. `GET /api/health`. Needs `APP_ENV` and `PRUDENT_API_URL` at runtime                                                                                 |

## Before a first deployed environment

These are prerequisites, not options. The rules and their reasons are in ADR-036 and ADR-037; the
acceptance test to run on the chosen host is at the end of ADR-037.

1. **Bootstrap (privileged, once per database), by infrastructure code:**
   - create the runtime login roles `prudent_app`, `prudent_worker` and `prudent_auth`, with
     passwords from the secret manager;
   - create a deployer role: `LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS`;
   - create the database **owned by the deployer**, then
     `REVOKE CREATE ON SCHEMA public FROM PUBLIC`.

   Locally, `infrastructure/docker/postgres/init-roles.sh` creates the runtime roles.

2. **Migrations** run as a one-off job, **as the deployer** (`MIGRATION_DATABASE_URL`), **before**
   new app versions start (`pnpm db:migrate`). The apps never hold this credential.
   `pnpm db:check-privileges` proves the migrations apply without superuser; CI runs it.
3. **Secrets** come from a secret manager, injected as environment variables at start; never
   `.env` files, never baked into an image. ADR-037 §2 lists each secret, the process that needs
   it, and how to rotate and recover it.
4. **Configuration in staging and production.** Each process refuses to boot, naming the key and
   never its value, unless all of these hold:
   - every database URL has `sslmode=verify-full`;
   - `AUTH_DATABASE_URL` is the `prudent_auth` role, not the API's;
   - `EVIDENCE_STORAGE=s3`, with an `https` `S3_ENDPOINT`;
   - CORS origins, the public URL and the portal URLs are `https`;
   - `AUTH_SECRET` and `PORTAL_KEYS` are random, not placeholders;
   - the worker's `SMTP_URL` uses TLS.

   The API's `/health/ready` also requires both of its database connections to report TLS 1.2+.

5. **TLS terminator and HSTS.** The edge in front of the API and the portals sends
   `Strict-Transport-Security: max-age=31536000` over HTTPS and permanently redirects plain HTTP.
   Add `includeSubDomains` only once every subdomain is HTTPS. Verify with
   `node scripts/check-hsts.mjs https://<api> https://<admin> https://<investor> https://<investee>`.
   The API does not set HSTS.
6. **Data residency.** Confirm the database region before production data arrives.
