# AGENTS.md

Guidance for any coding agent (and human) working in this repository. Read it before changing
anything. Where it and another document disagree, the code is the truth; fix whichever document is
wrong in the same change.

## What this is

**ARK Prudent** is governance and policy-enforcement infrastructure. Before an action runs, it
answers:

1. Who is asking?
2. Are they permitted?
3. Can it be enforced or blocked?
4. Does it need human approval?
5. Can it be audited?

It is **not** an agent builder, agent host, LLM host or workflow engine.

The repository is at the **foundation** stage. The platform plumbing is built and tested. Governance
endpoints (decisions, delegations, approvals, executions, evidence export) are **not built yet**.
Do not describe them as existing.

| Read                                   | For                                                                                                   |
| -------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| `docs/architecture/system-overview.md` | What exists, with diagrams                                                                            |
| `docs/adrs/ADR-SEQUENCE.md`            | Every decision (one ADR per file) and its status. **ADR-012, 013, 014, 018, 019, 020 await approval** |
| `docs/architecture/research/`          | Earlier product research. History; do not implement from it without checking the register             |

## Layout

| Path                                                                | What lives there                                                                     |
| ------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| `apps/prudent-platform`                                             | NestJS HTTP API (port 3100). Domain modules in `src/modules/`                        |
| `apps/prudent-worker`                                               | NestJS application context, **no HTTP**. Outbox relay and event consumers            |
| `apps/prudent-admin-portal` · `investor-portal` · `investee-portal` | Next.js (ports 3101 / 3102 / 3103)                                                   |
| `packages/contracts`                                                | Wire types shared by everything. A leaf: imports no other workspace package          |
| `packages/database`                                                 | Prisma schema, migrations, tenant transactions, outbox, inbox, idempotency, evidence |
| `packages/auth`                                                     | Token verification into `ActorContext`; the dev token issuer                         |
| `packages/validation`                                               | Env parsing; the `APP_ENV` allowlist                                                 |
| `packages/api-client` · `packages/ui`                               | Portal-only: API client and React primitives                                         |
| `tests/integration`                                                 | Real Postgres, real role privileges                                                  |
| `tests/e2e`                                                         | Built apps run as processes. Black box: never imports app source                     |

## Commands

```bash
pnpm infra:up && pnpm db:migrate    # Postgres on 127.0.0.1:5434, then migrations (as the schema owner)
pnpm dev                            # all five apps
pnpm dev:api | dev:worker | dev:admin | dev:investor | dev:investee   # one app, dependencies built first
pnpm build | typecheck | lint | test | boundaries | docs:check | format:check
pnpm test:integration               # needs the database
pnpm test:e2e                       # needs the database AND a fresh `pnpm build` (it runs dist/)
pnpm --filter @ark-prudent/database db:drift   # schema.prisma vs the migrated database
```

`pnpm --filter <app> dev` does **not** build the packages it imports. Use `pnpm dev:<app>`, or
`pnpm build` first.

## A change is done when

1. **Tests are written for it, not just run.** Endpoints and state changes get an e2e test against the
   built app that asserts the **effect** (rows, the resolved actor, the evidence chain), not only a
   status code.
2. **These pass, and you have read the numbers:** `format:check`, `boundaries`, `docs:check`, `typecheck`, `lint`,
   `test`, then `build`, then `test:integration` and `test:e2e`. A piped or truncated run that you
   did not read is not a pass. A suite that "passes" with fewer tests than before is a failure.
3. **A new guard has been seen to fail.** Break it deliberately, confirm the break actually applied,
   watch the specific test go red, then restore.
4. **After a schema change:** a new migration, `pnpm db:migrate`, then `db:drift` exits 0.
5. **Docs describe the change** in the same commit: the API overview, security foundation, and the
   decision register if a decision moved. Docs describe what is implemented, never what is planned.
6. **Re-run steps 2–3 after your last edit.**

## Invariants: never break these

| Rule                                                                                                                                                              | Where it is enforced                                              | Why                                                                                   |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| The tenant comes **only** from the verified token (`ActorContext.tenantId`), never a header, body or query                                                        | `AuthenticationGuard`, `TenancyService.scopeOf`                   | A tenant chosen by the caller is a cross-tenant read                                  |
| Tenant data is touched only inside `withTenantTx` / `TenancyService.inTenant`                                                                                     | Postgres row-level security (`app.tenant_id` set per transaction) | Without it, RLS matches **zero rows**; that fails closed, but it is still a bug       |
| Runtime roles stay unprivileged: the API is `prudent_app`, the worker is `prudent_worker`, and neither owns tables or bypasses RLS. Only migrations use the owner | `infrastructure/docker/postgres/init-roles.sh`, migration grants  | The owner bypasses RLS                                                                |
| Evidence is appended **in the same transaction** as the change it records, and is never updated or deleted                                                        | `EvidenceService.record(tx, …)`, triggers on `evidence_events`    | Evidence written after commit can be lost; evidence that can be edited proves nothing |
| Events are enqueued **in the business transaction** (`enqueueOutboxEvent(tx, …)`); consumers are idempotent through the inbox                                     | `packages/database/src/outbox.ts`, `inbox.ts`                     | Dual writes lose or invent events                                                     |
| Routes are **default-deny**: every route declares `@Public()`, `@AnyAuthenticated()` or `@RequireRoles(…)`                                                        | `AuthorizationGuard`                                              | An undeclared route must refuse, not allow                                            |
| Policy evaluation **fails closed**: error, timeout or unknown outcome means deny                                                                                  | `PolicyEvaluator`                                                 | Governance that allows on failure is not governance                                   |
| `approvals/` and `enforcement/` stay pure (no Nest, Prisma or database imports)                                                                                   | dependency-cruiser `pure-domain-modules`                          | They are the rules; keep them testable without infrastructure                         |
| No app imports another app; backend code never imports `ui`, `api-client`, React or Next                                                                          | dependency-cruiser                                                | Independent deployability                                                             |
| Developer-only behaviour is gated on the allowlist `isDeveloperEnvironment(APP_ENV)`, never `!== 'production'`                                                    | `packages/validation`                                             | `!== 'production'` also admits staging and typos                                      |
| Config errors name the **key**, never the value; logs redact `authorization` and cookies                                                                          | `parseEnv`, pino redact                                           | Env files hold credentials                                                            |
| The dev token issuer (`DEV_AUTH_ENABLED`) exists only in development/test, never beside a real identity provider                                                  | Config refusal plus a module-level check                          | It mints tokens anyone who can reach the API could use                                |

## Traps already paid for

- **TypeScript is pinned to 6.0.** typescript-eslint 8.77 requires `<6.1.0`, and the Nest CLI uses
  `~6.0.2`. TypeScript 6 defaults `types` to empty, so presets set `types` explicitly.
- **Prisma is pinned to 7.** Prisma 8 removes `$transaction`, which `withTenantTx` and the worker's
  inbox transaction use. Upgrading is a planned migration, not a version bump.
- **Migrations:**
  - SQL lives in `packages/database/prisma/migrations/`. Generate the DDL with
    `prisma migrate diff --from-config-datasource --to-schema prisma/schema.prisma --script`, then
    append RLS, grants, CHECKs and triggers by hand.
  - **Never edit a migration that has been applied anywhere shared.**
- **The generated Prisma client is not committed.** `db:generate` recreates it, and Turborepo runs it
  before `build`, `typecheck`, `lint` and `test`.
- **A tsconfig `extends` must not climb out of its package** (`../../`). Prisma's config loader
  resolves it through the pnpm symlink and fails. Base options live in
  `packages/typescript-config/base.json`.
- **dependency-cruiser:** use `doNotFollow` for `dist`, never `exclude`. Excluding `dist` silently
  dropped every cross-package edge, and the checker still reported "no violations".
- **Nest `enableShutdownHooks` re-raises SIGTERM**, so the exit code is lost. Both backends close
  explicitly through `exitGracefully` and must exit 0.
- **Container images use `pnpm deploy --prod --legacy`** to build a self-contained folder per app. A
  pruned workspace copy could not resolve `reflect-metadata` at runtime.
- **Each portal's `AGENTS.md` is written by `next dev`.** Leave it alone. It says the installed Next.js
  differs from your training data: read `node_modules/next/dist/docs/` before writing Next code.
- **Ports:** Postgres 5434, API 3100, portals 3101–3103. The e2e suite uses 3190–3198.

## Decisions are not yours to make silently

`docs/adrs/ADR-SEQUENCE.md` lists what is approved and what **awaits approval**:

- the policy engine (Cedar recommended);
- the identity provider;
- the portal session model;
- hosting;
- the API contract style;
- telemetry;
- the investor/investee product framing.

Do not implement around an open decision as though it were settled. If work depends on one, state
the dependency and do the independent part.

## Workflow: sessions, gradual commits, ADRs

The full rule is [ADR-022](docs/adrs/ADR-022-session-based-delivery-workflow.md).

**Branches:** `main` (released) ← `develop` (integration) ← `S{sprint}/session-{n}-{slug}` (one
session of work). There is no sprint branch; `S{n}/` is part of the name only.

```bash
git checkout develop
git checkout -b S1/session-3-policy-engine     # or branch from the session below, if stacked on unmerged work
# implement in small steps, one commit per coherent step:
git add <specific files> && git commit -m "feat(policy): cedar adapter behind the PolicyEngine port"
# before the session lands, the completion bar above must pass on the final commit
```

- **Landing.** Until a remote is approved, the owner reviews the session branch and it is merged
  locally with `git merge --no-ff` into `develop`. Once a remote exists, it lands by pull request
  into `develop`, never into `main`. Stacked sessions merge bottom-up.
- **Commits:** `type(scope): summary`; types `feat fix chore docs test refactor perf`; scopes are
  app or package names (`platform`, `worker`, `portals`, `database`, `auth`, `contracts`), or
  `adr`, `infra`, `ci`.
- **ADRs:**
  - A new decision gets `docs/adrs/ADR-NNN-slug.md` from `TEMPLATE.md`.
  - **The session that changes what an ADR describes updates its Status line, its row and the
    compact log in `ADR-SEQUENCE.md` in the same commit.**
  - "Accepted" must say what is still not built.
- **Releases:** at sprint close, merge `develop` into `main`, write the `CHANGELOG.md` entry
  **before** tagging, then `git tag -a vX.Y.Z`.

## Git rules

- **Never commit directly to `main` or `develop`.** Work lands from a session branch.
- **Never push, create a remote, or open a PR without explicit approval from the owner.**
- Never `push --force`, delete a branch, or rewrite published history.
- Never commit `.env` files, credentials or generated output. `.env.example` files hold placeholders only.
- Commits and PR descriptions carry no AI-tool attribution lines.
