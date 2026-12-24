# Architecture decisions (register)

This file is the canonical list of decisions for the **implemented** repository. The earlier research ADRs in [`research/adr/`](research/adr/README.md) were all _Proposed_. Where this register departs from them, it says so and gives the reason.

## Status meanings

| Status                        | Meaning                                                                                              |
| ----------------------------- | ---------------------------------------------------------------------------------------------------- |
| **Approved**                  | Confirmed by the project brief. It is not reopened here                                              |
| **Recommended — implemented** | Our decision, built and verified. It stands unless someone objects                                   |
| **Requires approval**         | A choice with real consequences. A placeholder or the safest default is in place until it is decided |

Evidence labels ([V] verified source, [E] executed here, [R] recommendation, [A] assumption) follow [external-architecture-review.md](external-architecture-review.md).

## Contradictions found while reviewing the earlier material

The new brief settled each of these explicitly. None was resolved silently.

| #   | Earlier material said                                                                                          | Now                                                                                                                        | Why                                                                                                      |
| --- | -------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| C1  | Research ADR-002 leaned towards Kysely over Prisma                                                             | **Prisma** (Approved)                                                                                                      | The brief confirms Prisma. Raw SQL through `$queryRaw` covers row-level security (RLS) and `SKIP LOCKED` |
| C2  | Research doc 15 proposed `apps/api`, `apps/worker`, `apps/console` and packages `kernel`/`platform`/`policy`/… | The **confirmed tree** from the brief                                                                                      | The brief fixes the repository and application names. Doc 15 is superseded; read it as history           |
| C3  | Research ADR-008 used BullMQ on Redis for wake-ups                                                             | **Postgres-only** outbox relay; no Redis                                                                                   | Fewer stateful dependencies at foundation volumes (D-08)                                                 |
| C4  | Research ADR-012 recommended contract-first OpenAPI (authored, then generated)                                 | **Code-first** via `@nestjs/swagger` for now                                                                               | No public contract exists yet. Listed as D-14 for approval                                               |
| C5  | The blueprint named the _repository_ `prudent-platform`                                                        | Repository `ark-prudent`; **`prudent-platform` is the backend app**                                                        | Brief                                                                                                    |
| C6  | The research says Prudent is industry-agnostic, with financial services as the first validation scenario       | The confirmed apps include `investor-portal` and `investee-portal`, and the role vocabulary includes `investor`/`investee` | **Not resolved; see D-20**                                                                               |

**Missing documents.** The blueprint's document map lists 16–20 (roadmap, quality and acceptance, a reuse assessment, final review). They were **never written**. Their substance is covered by this register and [security-foundation.md](../security/security-foundation.md).

---

## Decisions

### D-01: pnpm workspaces with Turborepo · Approved

- **Decision:** pnpm manages packages and links workspaces (`workspace:*`). Turborepo orchestrates builds, linting, type checking and tests with a dependency-aware, cached task graph.
- **Alternatives:** Nx (excluded by the brief); pnpm scripts alone, which have no task graph caching.
- **Evidence:** S1, S5, S10, S11 [V]. FULL TURBO 12/12 cached; per-app subgraph builds [E].
- **Trade-offs:** Turborepo needs declared outputs and env vars to cache correctly. A missing env declaration gives a stale cache hit, which is why `NEXT_PUBLIC_*` is hashed.
- **Implications:** Root scripts are thin `turbo run` wrappers. Each app keeps its own scripts, so `pnpm --filter <app> dev` works [E].

### D-02: Five independently buildable and deployable applications · Approved

- **Decision:** `prudent-platform` (API), `prudent-worker`, `prudent-admin-portal`, `investor-portal`, `investee-portal`. Each has its own package, env, entry point, build and artefact.
- **Evidence:** S3 and S4 [V]. Each app builds alone, and each portal runs alone from `.next/standalone` in e2e [E].
- **Trade-offs:** Three similar portal scaffolds. Shared UI and API access go through packages, not copy-paste.

### D-03: One modular backend, not microservices · Approved

- **Decision:** Domain modules are folders in one NestJS app. Boundaries are enforced by dependency-cruiser.
- **Evidence:** S9 [V]. Boundary rules proven by injection [E].
- **Trade-offs:** One database is a shared failure domain. Extraction later must go through module interfaces.
- **Reconsider when:** a component needs its own scaling or latency profile; the likely first is a gateway data plane.

### D-04: The worker is a Nest application context with an independent lifecycle · Recommended, implemented

- **Decision:**
  - No HTTP server.
  - Liveness via a heartbeat file and `dist/healthcheck.js`.
  - Explicit SIGTERM handling: drain, close the pool, exit 0.
  - Code is shared only through packages.
- **Alternatives:** A worker with an HTTP health port (rejected: the brief says it is not another API); Nest's `enableShutdownHooks` (rejected: it ends the process by re-raising the signal, so the exit code is lost) [E].
- **Evidence:** e2e test relays an event, checks the heartbeat, and checks `SIGTERM` gives exit code 0 [E].

### D-05: PostgreSQL 17 with Prisma 7.10 (pinned) · Approved (Prisma), Recommended (pin)

- **Decision:**
  - Prisma 7 with the `prisma-client` generator (CommonJS) and the `pg` driver adapter.
  - Plain-SQL migrations: generated DDL plus a hand-written invariants section.
  - `db:drift` guards the schema against the database.
- **Evidence:** The S12 page shows that Prisma 8 removes `$transaction` [V]. Drift check exits 0 [E].
- **Implications:** Upgrading to Prisma 8 is a planned migration. Its blast radius is `withTenantTx` and the worker's inbox transaction.

### D-06: Add `packages/database` (a deviation from the confirmed tree) · Recommended, implemented; please acknowledge

- **Decision:** One package owns the Prisma schema, migrations and persistence primitives (tenant transaction, outbox, inbox, idempotency, evidence chain).
- **Why:** Both deployables need them. Without a shared package, the worker would have to import the API's internals, which the brief forbids. The outbox _writer_ (API) and _claimer_ (worker) must agree on one table contract.
- **Alternatives:**
  - Duplicate the schema in each app: two sources of truth.
  - Put it in `contracts`: that would mix I/O into a leaf package.

### D-07: Tenant isolation is row-level security, separate roles and a transaction-local tenant · Recommended, implemented (from research ADR-004)

- **Decision:**
  - The runtime roles `prudent_app` and `prudent_worker` own nothing, cannot run DDL and do not bypass RLS. Migrations run as `prudent_owner`.
  - The tenant is set with `set_config(…, true)` inside `withTenantTx`. A missing tenant means **zero rows**.
  - `TenantScope` is a branded type obtained only from an authenticated actor.
- **Evidence:** 6 isolation tests and 4 grant tests. Disabling RLS fails 4 tests [E].
- **Trade-offs:** Every tenant query runs in a transaction. Superusers still bypass RLS, which is why the runtime roles are not superusers.

### D-08: Transactional outbox in Postgres, a leased `SKIP LOCKED` relay and an inbox · Recommended, implemented

- **Evidence:** S7 [V]. Six integration tests, with an injection proof [E].
- **Deviation:** No Redis or BullMQ yet (contradiction C3).
- **Reconsider when:** measured relay lag or poll load justifies push wake-ups.

### D-09: Idempotency semantics in the persistence layer · Recommended, implemented (from research ADR-009)

- **Not yet built:** the HTTP interceptor. It arrives with the first mutating endpoint.

### D-10: Evidence is a per-tenant hash chain, written in the same transaction and append-only · Recommended, implemented (research ADR-010, part 1)

- **Not yet built:** signed checkpoints, RFC 3161 timestamps, WORM export, the offline verifier and crypto-shredding.

### D-11: Temporal deferred · Recommended

- **Decision:** Approvals are a Postgres state machine; the pure rules are implemented and tested. Temporal arrives only with multi-step external execution.
- **Evidence:** S8 [V].

### D-12: Policy engine · **Requires approval**

- **In place:** a `PolicyEngine` port and a fail-closed `PolicyEvaluator`. Errors, timeouts, reported evaluation errors and unknown outcomes all become **deny**. The only binding is `DenyAllPolicyEngine`.
- **Recommendation:** Cedar (`@cedar-policy/cedar-wasm`) in-process, per research ADR-005.
- **Blocks:** any real decision endpoint.

### D-13: Identity provider and token profile · **Requires approval**

- **In place:**
  - JOSE verification, asymmetric algorithms only (EdDSA/ES256 by default).
  - Issuer and audience enforced; the tenant comes from the `tenant_id` claim; RFC 8693 `act` maps to the acting agent.
  - With no identity provider configured (allowed in development and test only), every protected route answers 401. Configuration **refuses to boot** without one in staging or production.
- **Open:** which identity provider (Entra, Okta, Auth0, Keycloak, …), the claim names, and whether a server-side delegation store is added in milestone 1.
- **Interim (implemented):** a development token issuer (`POST /dev/auth/token`, `DEV_AUTH_ENABLED`) so the authenticated paths can be exercised now. It is development/test only, refused next to a real provider, and keeps its key in memory per process. **It is not a login for deployed environments** and does not satisfy the take-home's requirement for credentials for three roles; that needs this decision plus D-18.

### D-14: API contract style · **Requires approval**

- **In place:** code-first OpenAPI at `/docs/openapi.json`, disabled in production by configuration.
- **Recommendation:** decide before the first partner-facing endpoint. Contract-first if SDKs are planned (contradiction C4).

### D-15: TypeScript 6.0 (not 7) · Recommended, implemented

- **Evidence [E]:**
  - typescript-eslint 8.77 declares `typescript >=4.8.4 <6.1.0`.
  - The Nest CLI 12.1 depends on `~6.0.2`.
  - TypeScript 6 changed defaults (for example `types` is empty by default), so every preset sets `types` explicitly.

### D-16: Configuration · Recommended, implemented

- **Decision:**
  - Per-app env files and zod schemas.
  - `APP_ENV` is **required, with no default**. Developer-only behaviour uses an allowlist (`development`/`test`).
  - Errors name the key, **never the value**, which is proven by unit and e2e tests.
  - Unsafe combinations are refused at boot: production without an identity provider, and OpenAPI enabled in production.

### D-17: Observability · Recommended, partially implemented

- **In place:** pino JSON logs, correlation ids and redaction.
- **Not implemented:** OpenTelemetry traces and metrics, and the backend for them.
- **Requires approval:** the telemetry backend.

### D-18: Portal authentication and session model · **Requires approval**

- No portal has authentication yet. The portals call only the public health endpoint.
- **Options:**
  - The portal's server holds the session and calls the API with a user token.
  - A backend-for-frontend per portal.
- **Decide before:** any portal shows tenant data.

### D-19: Hosting targets · **Requires approval**

- **Available:** container images (Dockerfiles provided) or a managed platform for the portals.
- **Recommendation [R]:**
  - **Portals:** a managed Next.js host, with one project per portal and its root directory set to `apps/<portal>`. Pushes deploy, preview URLs come free, and `turbo-ignore` skips portals a commit did not touch. No image to build or ship. `Dockerfile.portal` remains the self-hosted fallback.
  - **API and worker:** containers (`Dockerfile.backend`). The worker is a long-running process with no HTTP port, which serverless and edge platforms do not host.
- **Data residency:** if Nigerian payment data is in scope, residency constrains the choice.

### D-20: Product boundary versus confirmed app names · **Requires approval** (contradiction C6)

- **The conflict:** The confirmed portals and the role vocabulary (`investor`, `investee`) are specific to one industry. The research positions Prudent as industry-agnostic, with financial payouts as the first validation scenario.
- **What was done:** Nothing in the backend domain modules depends on investor or investee concepts. The words exist only in portal names and the `ROLES` list in `@ark-prudent/auth`.
- **Options:**
  - (a) These portals belong to the first customer scenario and stay, with the platform kept agnostic.
  - (b) Rename them to generic roles (for example `principal-portal` and `counterparty-portal`).
  - (c) Prudent is an investment-monitoring product, and the research positioning should be revised.
- **This is a product decision, not an engineering one.**

### D-21: Engineering practices: proof over assertion · Recommended, applied

- **Decision:** every control has a mechanism that enforces it and a test that has been seen to fail without it. Rules that exist only in documentation do not count.

| Practice | Where it is applied | Why |
|---|---|---|
| API and worker as separate deployables sharing packages | D-04 | Different failure modes and scaling signals |
| Transactional outbox with `SKIP LOCKED`, leases, lease fencing and an inbox | D-08 | Dual-write safety; safe on several replicas |
| Idempotency: replay / 409 / 422, hash over the concrete resource, lease takeover | D-09 | Retries are normal for agents |
| `APP_ENV` required, developer behaviour on an allowlist | D-16 | Staging must never inherit developer routes |
| Append-only, hash-chained evidence | D-10 | Integrity against privileged writers |
| Schema drift check | `db:drift`, CI | Schema and database diverge silently otherwise |
| Injection proofs for every guard | [external-architecture-review.md](external-architecture-review.md) | A test that has never failed proves nothing |
| `pull_request` CI trigger with no branch filter | `ci.yml` | Stacked PRs would otherwise run zero checks |
| Digest-pinned base images | Dockerfiles, compose | A reproducible answer to "which Node, which Postgres" |
| Boundaries enforced by a tool in CI | dependency-cruiser | A documented boundary with no enforcement is worse than none |

**Ruled out:**
- Shared HMAC JWT secrets (asymmetric only here).
- Trusting a tenant header (the tenant comes from the token).
- Audit written after commit, or with failures swallowed (evidence is in the transaction).
- Skipping malformed policies (fail-closed here).
- Guards that allow undeclared routes (default-deny here).
- Test suites outside the standard commands (integration and e2e are explicit turbo tasks and CI jobs).
