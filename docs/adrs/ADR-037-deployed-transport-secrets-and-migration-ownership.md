# ADR-037: Deployed environments refuse insecure transport, secrets come from a manager, migrations run without superuser, HSTS lives at the edge

**Status:** Accepted — provider-independent parts built in S1/session-21 and merged to develop (PR #18); running in the assessment demo, not in production; provider acceptance awaits ADR-019
**Date:** 2026-12-25 · **Session:** S1/session-21
**Supersedes / amends:** amends ADR-016 (configuration: what staging and production refuse at
boot); amends ADR-019 (what any hosting choice must provide; it does not choose one); amends ADR-007
(the migration owner is not a superuser when deployed).

## Context

Session 20 left four deployment weaknesses, each deferred because no hosting decision exists:

- **Transport.** In staging and production the platform accepted all of these:
  - a `DATABASE_URL` without TLS;
  - evidence on local disk (lost with the container);
  - `http` CORS origins or S3 endpoint;
  - plain-text SMTP.
- **Secrets.** Nothing said where deployed secrets come from, or how they are rotated.
- **Migration ownership.** Locally the migration role `prudent_owner` is the container's superuser,
  so "migrations apply" proved nothing about a managed host, where the deploying role never is one.
  A SECURITY DEFINER function owned by a superuser would also run with superuser rights.
- **HSTS.** The API cannot set it meaningfully: only the TLS terminator knows the connection was
  HTTPS.

This ADR does **not** choose a provider. It states what every deployed environment must satisfy,
builds what can be built without one, and lists the test to run once one is chosen.

## Decision

### 1. Transport: refuse at boot, verify on the wire

`APP_ENV=staging|production` refuses to start unless:

| Setting                                                               | Rule                                                                                                                                | Where                                  |
| --------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------- |
| `DATABASE_URL`, `AUTH_DATABASE_URL` (API), `DATABASE_URL` (worker)    | exactly one `sslmode=verify-full`; no `ssl=`/`uselibpqcompat=` override. Certificate chain and host name are verified by the client | `packages/validation/src/transport.ts` |
| `EVIDENCE_STORAGE`                                                    | `s3`                                                                                                                                | platform config                        |
| `S3_ENDPOINT`, every `CORS_ORIGINS`, `API_PUBLIC_URL`, `PORTAL_URL_*` | `https://`                                                                                                                          | platform config                        |
| `SMTP_URL` (worker)                                                   | present; `smtps://`, or `smtp://` with `requireTLS=true`; no `ignoreTLS`, `rejectUnauthorized` or `secure` override                 | worker config                          |

Config errors name the key and never the value.

The URL rule says what was **asked for**. The server is also asked what it **negotiated**:
`pg_stat_ssl` for the connection's own backend (`packages/database/src/connection-security.ts`).

- **At boot,** deployed, a connection the server reports as plaintext, or below TLS 1.2, stops the
  process.
- **On every readiness probe,** deployed, the same rule runs on both API connections (the API role
  and `prudent_auth`). A failing connection makes `/health/ready` answer 503 with
  `reason: not_encrypted`.
- **An unreachable database at boot** is logged as "not verified" rather than crashing. The instance
  stays live and not-ready, as before, and readiness verifies the connection once the database
  answers.
- **Outside staging and production,** nothing is queried, so local PostgreSQL on loopback works
  without TLS.

### 2. Secrets: a manager, injected as environment, never in an image

| Secret                                       | Process             | Notes                                                                                      |
| -------------------------------------------- | ------------------- | ------------------------------------------------------------------------------------------ |
| `DATABASE_URL` (`prudent_app`)               | API                 | password inside the URL                                                                    |
| `AUTH_DATABASE_URL` (`prudent_auth`)         | API                 | must be a different role from `DATABASE_URL` (ADR-036); refused at boot if the same        |
| `AUTH_SECRET`                                | API                 | signs session tokens; placeholder and low-variety values refused                           |
| `PORTAL_KEYS`                                | API, portal servers | comma-separated; placeholder and low-variety values refused                                |
| `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`   | API                 | bucket-scoped key, read/write on the evidence bucket only                                  |
| `DATABASE_URL` (`prudent_worker`)            | worker              |                                                                                            |
| `SMTP_URL`                                   | worker              | credentials inside the URL                                                                 |
| `MIGRATION_DATABASE_URL` (the deployer role) | migration job only  | never given to the API or worker                                                           |
| runtime role passwords                       | bootstrap only      | set by infrastructure code when it creates `prudent_app`, `prudent_worker`, `prudent_auth` |

Rules, independent of provider:

- **Storage and injection.** The values live in the provider's secret manager and reach the process
  as environment variables at start. They are never built into an image (`.dockerignore`
  excludes every `.env*` but the examples from the build context), never committed (`.env*` is git-ignored except the examples), and never logged: config
  errors print keys only, and pino redacts `authorization`, `x-portal-key`, `cookie` and
  `set-cookie`.
- **Rotation, no downtime:**
  - Database passwords: set a new password on the role, update the secret, restart the processes
    (each reads its URL once at start). Old connections stay until they close.
  - `PORTAL_KEYS`: accept two keys at once. Add the new key, roll the portals, remove the old key.
  - `AUTH_SECRET`: rotating it signs every session out, so do it deliberately, as an incident
    response.
- **Recovery.** A leaked runtime-role password: rotate that role alone, since the others are
  separate. A leaked `AUTH_DATABASE_URL`: rotate it and delete every `auth_session` row, which ends
  every session. A leaked `AUTH_SECRET`: rotate it, with the same effect.

### 3. Migrations run as a non-superuser owner

Two steps, kept apart:

- **Bootstrap**, privileged, once per database, run by infrastructure code:
  - create the runtime roles with LOGIN and passwords from the secret manager;
  - create a deployer role with LOGIN, NOSUPERUSER, NOCREATEDB, NOCREATEROLE and NOBYPASSRLS;
  - create the database owned by the deployer;
  - `REVOKE CREATE ON SCHEMA public FROM PUBLIC`.
- **Migrations**, unprivileged: `prisma migrate deploy` as the deployer, before new versions start.
  The deployer owns every table, view, sequence and function it creates.

What this needs from the migrations, and what they already satisfy:

- The only extension, `pg_trgm`, is a **trusted** extension. A database owner may create it, and
  PostgreSQL makes its functions owned by the bootstrap superuser; none of them is SECURITY DEFINER.
- Every SECURITY DEFINER function is owned by the deployer, which is neither superuser nor
  BYPASSRLS. No table FORCEs RLS, so the functions read their own tables as the owner. That is the
  intended path, and it does not depend on superuser.
- Grants to the runtime roles are issued by the deployer, as owner of the objects.

`scripts/check-migrations-least-privilege.mjs` (`pnpm db:check-privileges`, in CI after migrate)
runs this split against a throwaway database and checks the result:

- all migrations apply as a non-superuser;
- every relation and every function of ours is owned by the deployer;
- the only extension is `pg_trgm`, and none of its functions is a definer;
- no definer function is owned by a superuser or BYPASSRLS role;
- no table FORCEs RLS;
- RLS tables and triggers match the main database;
- the runtime roles keep their privileges there: `prudent_app` refused the auth tables and seeing
  no rows outside a tenant; `prudent_auth` reading only the auth tables.

The script drops the database and role afterwards.

### 4. HSTS at the TLS terminator

The edge (load balancer, CDN or reverse proxy) sends
`Strict-Transport-Security: max-age=31536000` on every HTTPS response for the API and the three
portals. Plain HTTP answers with a permanent redirect (301 or 308) to the same host over HTTPS.

- `includeSubDomains` is added only when every subdomain of the registered domain serves HTTPS.
- `preload` comes only after that, and only as a deliberate decision: removal from the preload list
  takes months.

The API does not set HSTS. Local development runs over plain HTTP and must not be pinned to HTTPS.

`scripts/check-hsts.mjs` is the acceptance test to run against the deployed origins. It checks:

- exactly one well-formed header;
- `max-age` of at least one year;
- `includeSubDomains` when `--include-subdomains` is given;
- no `preload` without `includeSubDomains`;
- a permanent same-host HTTPS redirect from plain HTTP.

Its rules are unit tested (`scripts/check-hsts.test.mjs`, in CI). **No response from the API, and
no test in this repository, proves HSTS is active at the production edge.** Only running the script
against the real origins does.

## Alternatives

- **Choose a provider now** and write its infrastructure code. The brief rules this out without an
  agreed hosting decision, and ADR-019 still requires approval.
- **`sslmode=require`.** Encrypts but verifies no certificate, so a man in the middle with any
  certificate is accepted. `verify-full` is the only mode that checks the host.
- **Trust the URL rule alone.** It describes intent. The server-side check catches a proxy or driver
  default that silently downgrades.
- **Crash at boot when the database is unreachable,** to force verification. That turns a database
  blip into a crash loop and removes the live-but-not-ready state orchestrators rely on. Readiness
  gives the same guarantee without that cost.
- **Set HSTS in the API.** It would be correct only if every hop in front of the API were HTTPS,
  which the API cannot know. It would also leave the portals uncovered.

## Consequences

- A deployed environment needs:
  - a PostgreSQL server certificate the client trusts, with a matching host name;
  - an S3-compatible bucket;
  - an SMTP relay that supports TLS;
  - a secret manager;
  - an edge that terminates TLS and can add a response header.
- **Deliberately not built:**
  - provider infrastructure code (ADR-019);
  - certificate pinning;
  - mutual TLS to the database;
  - automatic secret rotation.
- **Worker gap:** the worker has no readiness probe. If its database is unreachable at boot, its TLS
  is not re-verified from the server side, and it relies on `sslmode=verify-full`, which
  node-postgres does not downgrade.

## Verification

- `packages/validation/src/transport.spec.ts` covers every URL rule, including that the value is
  never echoed.
- `apps/prudent-platform/src/config/config.spec.ts` and `apps/prudent-worker/src/config.spec.ts`
  cover the deployed refusals.
- `packages/database/src/connection-security.spec.ts` covers:
  - refusal of plaintext and TLS below 1.2;
  - "unverified" rather than a crash when the database is unreachable, without keeping the error
    text;
  - nothing queried when not deployed.
- `tests/e2e/src/platform.e2e.spec.ts`: readiness reports both connections; an unreachable database,
  or only the auth connection being down, means 503 while still live.
- `pnpm db:check-privileges` (CI): migrations as a non-superuser.
- `pnpm test:scripts` (CI): the HSTS rules.
- **Provider acceptance test, to run once ADR-019 is decided** (none of it is provable here):
  1. On the real host, `SELECT ssl, version FROM pg_stat_ssl WHERE pid = pg_backend_pid()` as each
     runtime role returns `t` and TLS 1.2 or 1.3. `/health/ready` returns 200 with both checks up.
  2. Point `DATABASE_URL` at the server's IP instead of the host name. The API must fail to connect,
     because the host name no longer matches the certificate.
  3. `pnpm db:check-privileges` with `MIGRATION_DATABASE_URL` set to the provider's bootstrap admin,
     against a scratch database on the real server.
  4. `node scripts/check-hsts.mjs https://<api> https://<admin> https://<investor> https://<investee>`
     passes.
  5. The image contains no `.env` (`docker run --rm <image> ls -a`). A boot with a deliberately bad
     secret prints the key, not the value.
  6. Optional timing comparison of password-reset requests for a known and an unknown email from
     the deployed environment (ADR-036).
