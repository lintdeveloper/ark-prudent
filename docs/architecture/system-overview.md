# System overview

**What this describes:** the repository **as implemented** on 2026-12-24 (the foundation milestone). Planned work is marked _not implemented_.

ARK Prudent is governance and policy-enforcement infrastructure. Before an action runs, it answers five questions:

1. Who is asking?
2. Are they permitted?
3. Can it be enforced or blocked?
4. Does it need human approval?
5. Can it be audited later?

It is **not** an agent builder, agent host, LLM host or general workflow engine. The product research is in [`research/`](research/01-product-and-architecture-overview.md).

## The monorepo

```mermaid
flowchart TB
  subgraph repo["ark-prudent (pnpm workspaces + Turborepo)"]
    subgraph apps["apps/ (independently deployable)"]
      API["prudent-platform<br/>NestJS HTTP API"]
      WRK["prudent-worker<br/>NestJS app context, no HTTP"]
      ADM["prudent-admin-portal<br/>Next.js"]
      INV["investor-portal<br/>Next.js"]
      INE["investee-portal<br/>Next.js"]
    end
    subgraph pk["packages/ (shared, built to dist)"]
      C[contracts]
      V[validation]
      AU[auth]
      DB[database]
      AC[api-client]
      UI[ui]
      TC[typescript-config]
      EC[eslint-config]
    end
    subgraph t["tests/"]
      IT[integration]
      E2E[e2e]
    end
    INF["infrastructure/docker<br/>docker-compose.yml"]
  end
  PG[(PostgreSQL 17)]
  API --> PG
  WRK --> PG
  IT --> PG
  E2E -. spawns built apps .-> API
  E2E -. spawns .-> WRK
  E2E -. spawns standalone .-> INV
```

## The five applications

```mermaid
flowchart LR
  subgraph browsers[Users]
    OP[Prudent operators]
    IR[Investors]
    IE[Investees]
  end
  OP --> ADM[prudent-admin-portal :3101]
  IR --> INV[investor-portal :3102]
  IE --> INE[investee-portal :3103]
  ADM -- "server-side fetch<br/>@ark-prudent/api-client" --> API
  INV -- same --> API
  INE -- same --> API
  INT["Integrating systems<br/>(SaaS apps, enforcement points)"] -- "HTTPS + bearer token" --> API[prudent-platform :3100]
  API -- "SQL as prudent_app (RLS)" --> PG[(PostgreSQL)]
  WRK[prudent-worker] -- "SQL as prudent_worker" --> PG
  API -. "outbox rows" .-> PG
  PG -. "claimed by" .-> WRK
```

| App                    | Owns                                                         | Runtime artefact                                      | Implemented today                                                                                                                     |
| ---------------------- | ------------------------------------------------------------ | ----------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| `prudent-platform`     | HTTP APIs, validation, application services, domain modules  | `node dist/main.js` (container: `Dockerfile.backend`) | Health (live/ready), `GET /v1/identity/me`, OpenAPI, global authentication and authorization guards, problem details, correlation ids |
| `prudent-worker`       | Async processing, event consumption, retries, scheduled jobs | `node dist/main.js` (container: `Dockerfile.backend`) | Outbox relay with leases, retries and dead-lettering; inbox; heartbeat; graceful drain. **No consumers registered yet**               |
| `prudent-admin-portal` | Internal administration                                      | `.next/standalone` (`Dockerfile.portal`)              | Shell, API connectivity status, own `/api/health`                                                                                     |
| `investor-portal`      | Investor-facing UI                                           | same                                                  | same                                                                                                                                  |
| `investee-portal`      | Investee-facing UI                                           | same                                                  | same                                                                                                                                  |

## Request path (prudent-platform)

```mermaid
sequenceDiagram
  autonumber
  participant C as Client
  participant L as pino-http (correlation id)
  participant AN as AuthenticationGuard (global)
  participant AZ as AuthorizationGuard (global)
  participant H as Controller
  participant T as TenancyService.inTenant
  participant PG as PostgreSQL (RLS)
  participant F as ProblemDetailsFilter
  C->>L: request (+ optional x-request-id)
  L->>AN: id accepted if safe, else minted; echoed on response
  AN->>AN: @Public? else verify bearer (JOSE, issuer, audience, asymmetric)
  AN-->>F: 401 if missing/invalid/no IdP configured
  AN->>AZ: ActorContext (tenant from token)
  AZ->>AZ: default-deny: route must declare roles or @AnyAuthenticated
  AZ-->>F: 403
  AZ->>H: allowed
  H->>T: scopeOf(actor) → TenantScope
  T->>PG: BEGIN; set_config('app.tenant_id', …, true); queries; COMMIT
  H-->>C: 2xx JSON
  F-->>C: application/problem+json {code, correlationId}
```

## Asynchronous path (API to worker)

```mermaid
sequenceDiagram
  autonumber
  participant API as prudent-platform
  participant PG as PostgreSQL
  participant W as prudent-worker (1..n replicas)
  participant CN as Consumer (none registered yet)
  API->>PG: BEGIN (tenant tx) — business change + evidence + outbox row — COMMIT
  loop every OUTBOX_POLL_INTERVAL_MS
    W->>PG: UPDATE … WHERE id IN (SELECT … FOR UPDATE SKIP LOCKED) — lease batch
    W->>PG: BEGIN; INSERT inbox_receipts ON CONFLICT DO NOTHING; consumer effect; COMMIT
    alt all consumers succeeded
      W->>PG: status=published (fenced on lease holder)
    else a consumer failed
      W->>PG: attempts<max → retry with jittered back-off, else status=dead
    end
    W->>W: touch heartbeat file
  end
```

**Delivery guarantees:**

- **At least once.** A crash between a consumer commit and `published` causes a redelivery.
- **Duplicates are harmless.** The inbox turns a redelivery into a no-op for each consumer.
- **Rollbacks leave nothing behind.** A rolled-back business transaction never produces an event.

## Backend module boundaries

```mermaid
flowchart TB
  subgraph platform["apps/prudent-platform/src"]
    subgraph infra[infrastructure + config]
      CFG[config]
      DBM[database.module]
      PDF[problem-details.filter]
    end
    H[health]
    ID["identity<br/>AuthenticationGuard, @Public, @CurrentActor, /v1/identity/me"]
    AZ["authorization<br/>AuthorizationGuard, @RequireRoles, @AnyAuthenticated (default-deny)"]
    TN["tenancy<br/>TenancyService: scopeOf, inTenant"]
    PO["policy<br/>PolicyEngine port, PolicyEvaluator (fail-closed), outcome lattice"]
    EN["enforcement (pure)<br/>actionDigest, assertExecutionPermitted"]
    AP["approvals (pure)<br/>castVote, expireIfDue, cancel"]
    EV["evidence<br/>EvidenceService (hash chain in caller's tx)"]
  end
  ID --> CFG
  TN --> DBM
  EV --> TN
  EN -. types .-> PO
  H --> DBM
  TN --> DBPKG[("@ark-prudent/database")]
  EV --> DBPKG
  ID --> AUTH[("@ark-prudent/auth")]
```

| Module                | Status                                                                 | Public interface                                                             |
| --------------------- | ---------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| Identity              | Implemented                                                            | `AuthenticationGuard`, `@Public()`, `@CurrentActor()`, `GET /v1/identity/me` |
| Tenancy               | Implemented                                                            | `TenancyService.scopeOf(actor)`, `.inTenant(scope, fn)`                      |
| Authorization         | Implemented                                                            | `@RequireRoles(...)`, `@AnyAuthenticated()`, `evaluateRouteAccess`           |
| Policy evaluation     | Port and fail-closed evaluator; **engine awaiting approval (ADR-012)** | `PolicyEvaluator.evaluate(request)`                                          |
| Execution enforcement | Pure rules (persistence and tokens are milestone 3)                    | `actionDigest`, `assertExecutionPermitted`                                   |
| Human approvals       | Pure rules (persistence, timers and notifications are milestone 3)     | `castVote`, `expireIfDue`, `cancel`                                          |
| Audit evidence        | Chain append and verify (sealing is milestone 4)                       | `EvidenceService.record(tx, scope, …)`, `.verify(scope)`                     |

Module rules that are **enforced** (`pnpm boundaries`):

- Approvals and enforcement cannot import Nest, Prisma, `@ark-prudent/database`, or the platform's infrastructure or config.
- Apps never import other apps.
- Backend code never imports frontend packages.

## Data model (implemented tables)

| Table                  | Purpose                                   | Row-level security                     | Runtime grants                                                                                         |
| ---------------------- | ----------------------------------------- | -------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| `tenants`              | Tenant registry                           | app: own row only                      | app: select, insert, update                                                                            |
| `idempotency_records`  | Idempotency keys and stored responses     | app: tenant                            | app: select, insert, update                                                                            |
| `outbox_events`        | Transactional outbox                      | app: tenant (insert only); worker: all | app: insert; worker: select, update                                                                    |
| `inbox_receipts`       | Consumer deduplication                    | —                                      | worker: select, insert                                                                                 |
| `evidence_chain_heads` | Per-tenant chain head (lock and sequence) | app: tenant                            | app: select, insert, update                                                                            |
| `evidence_events`      | Append-only evidence chain                | app: tenant; worker: read              | app: select, insert; worker: select. **UPDATE, DELETE and TRUNCATE refused by trigger for every role** |
