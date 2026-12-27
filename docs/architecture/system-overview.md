# System overview

**What this describes:** the repository **as implemented** on `develop` at S1/session-46 (2026-12-27). Planned work is marked _not implemented_. An assessment demo runs this code on one host (ADR-019, amended); production is not deployed.

**Prudent Monitoring** is a transaction-monitoring and portfolio-intelligence platform. Prudent independently monitors the commercial transactions that investors finance (agriculture, commodities, mining, general commerce). It verifies what happened, publishes monitoring reports, raises risk alerts and tracks repayments and outstanding exposure. The scope and acceptance criteria are defined by [the Ark assessment](../product/ark-assessment.md); see [ADR-020](../adrs/ADR-020-product-scope-prudent-monitoring.md).

| User type     | Portal                 | What they do                                                                                                                                                         |
| ------------- | ---------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Prudent staff | `prudent-admin-portal` | Create transactions on behalf of investees; record monitoring findings and evidence; verify and publish reports; record repayments; raise alerts and recommendations |
| Investor      | `investor-portal`      | See the transactions they finance: published reports, milestones, deployed capital, repayments, exposure, risk alerts, commodity prices                              |
| Investee      | `investee-portal`      | See their own transaction records, published reports, obligations, risks, and which investors have access                                                            |

**Built:** the engineering foundation (five apps, authentication, role checks, tenant isolation, the audit trail, the outbox and worker, tests and containers); organizations, memberships, transactions, investor access grants, principal repayments and exposure, with record-level access (ADR-023); monitoring reports with hashed evidence, review with remarks, four-eyes publication and corrections (ADR-026); risk alerts raised automatically (procurement shortfall on publication; adverse price and overdue milestone on a schedule) and manually, with recommendations to both parties (ADR-027, ADR-032); commodity prices from IMF, CBN and a secondary FX source, freshness and mark-to-market valuation, with sesame simulated and labelled so (ADR-028); milestones computed from verified figures only (ADR-030); organization profiles with corrections, and amendments to transaction terms (ADR-031); membership lifecycle and activity history (ADR-032); closing a transaction, after which its investor keeps read-only history (ADR-033); repayment reversal (ADR-034); typed API client and keyset paging (ADR-035); auth-role isolation and transport security (ADR-036, ADR-037); request body limits (ADR-038); a sealed, offline-verifiable audit trail (ADR-039, ADR-042); dependency, SBOM and container-image checks (ADR-040); alert emails, opt-in per person (ADR-041); OpenTelemetry, off unless configured (ADR-017). **The three portals** (ADR-018, S1/session-22 to 33) sign people in with a sealed per-portal session, admit each person only to their own portal, serve a nonce-based Content-Security-Policy, and cover every action the API supports, against the API only. **Not built:** webhooks, two-factor sign-in, a production deployment.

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
      TL[telemetry]
      AU[auth]
      DB[database]
      AC[api-client]
      MD[market-data]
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
    OP[Prudent staff]
    IR[Investors]
    IE[Investees]
  end
  OP --> ADM[prudent-admin-portal :3101]
  IR --> INV[investor-portal :3102]
  IE --> INE[investee-portal :3103]
  ADM -- "server-side fetch<br/>@ark-prudent/api-client" --> API
  INV -- same --> API
  INE -- same --> API
  API[prudent-platform :3100]
  API -- "SQL as prudent_app (RLS)" --> PG[(PostgreSQL)]
  WRK[prudent-worker] -- "SQL as prudent_worker" --> PG
  API -. "outbox rows" .-> PG
  PG -. "claimed by" .-> WRK
```

| App                    | Owns                                                         | Runtime artefact                                      | Implemented today                                                                                                                                                                                  |
| ---------------------- | ------------------------------------------------------------ | ----------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `prudent-platform`     | HTTP APIs, validation, application services, domain modules  | `node dist/main.js` (container: `Dockerfile.backend`) | Every domain module below; health (live/ready), sign-in and invitations, OpenAPI in development, global guards, the response envelope, correlation ids, rate and body limits                       |
| `prudent-worker`       | Async processing, event consumption, retries, scheduled jobs | `node dist/main.js` (container: `Dockerfile.backend`) | Outbox relay with leases, retries and dead-lettering; inbox; heartbeat; graceful drain. Consumers: invitation, password-reset and alert emails. Jobs: market prices, audit seals, rate-limit sweep |
| `prudent-admin-portal` | Internal administration                                      | `.next/standalone` (`Dockerfile.portal`)              | Sign-in, per-portal admission, Prudent's screens: organizations, people, transactions, reports, alerts, recommendations, milestones, market, audit; own `/api/health`                              |
| `investor-portal`      | Investor-facing UI                                           | same                                                  | The investor's book, transactions, published reports and evidence, alerts, recommendations, milestones, market, activity                                                                           |
| `investee-portal`      | Investee-facing UI                                           | same                                                  | The investee's own transactions, reports, alerts, recommendations (with its response), milestones, who has access                                                                                  |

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
  participant F as ApiErrorFilter
  C->>L: request (+ optional x-request-id)
  L->>AN: id accepted if safe, else minted; echoed on response
  AN->>AN: @Public? else look up the signed session (Better Auth, Postgres) and enforce 8 h absolute
  AN-->>F: 401 if missing, forged, idle-expired or too old
  AN->>AZ: ActorContext (tenant from the session's user)
  AZ->>AZ: default-deny: route must declare roles, @AnyAuthenticated or @SessionOnly
  AZ->>AZ: membership read from the database: active? role allowed?
  AZ-->>F: 403
  AZ->>H: allowed
  H->>T: scopeOf(actor) → TenantScope
  T->>PG: BEGIN; set_config('app.tenant_id', …, true); queries; COMMIT
  H-->>C: 2xx {status: true, message, data, meta?}
  F-->>C: {status: false, message, code, fields?, meta?, requestId}
```

## Asynchronous path (API to worker)

```mermaid
sequenceDiagram
  autonumber
  participant API as prudent-platform
  participant PG as PostgreSQL
  participant W as prudent-worker (1..n replicas)
  participant CN as Consumer (e.g. an email)
  API->>PG: BEGIN (tenant tx) — business change + audit entry + outbox row — COMMIT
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
      PDF["api-error.filter, response-envelope, validation"]
    end
    H[health]
    ID["identity<br/>Better Auth, AuthenticationGuard, @Public, @CurrentActor, /v1/auth/*, rate limiter"]
    INV["invitations<br/>Invitation aggregate + repository, /v1/invitations/*"]
    AZ["authorization<br/>AuthorizationGuard, @RequireRoles, @AnyAuthenticated (default-deny)"]
    TN["tenancy<br/>TenancyService: scopeOf, inTenant"]
    EV["audit (audit trail)<br/>AuditTrailService (hash chain in caller's tx)"]
    OR["organizations<br/>MembershipService.asMember: externalId → user → membership → org"]
    TX["transactions<br/>transactions, access grants, repayments, exposure"]
  end
  ID --> CFG
  TN --> DBM
  EV --> TN
  H --> DBM
  TN --> DBPKG[("@ark-prudent/database")]
  EV --> DBPKG
  OR --> TN
  TX --> OR
  TX --> EV
  ID --> AUTH[("@ark-prudent/auth")]
```

| Module        | Status                                                                                                                                                                                               | Public interface                                                                                                                                                        |
| ------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Identity      | Implemented                                                                                                                                                                                          | `AuthenticationGuard`, `@Public()`, `@CurrentActor()`, `/v1/auth/*`                                                                                                     |
| Tenancy       | Implemented                                                                                                                                                                                          | `TenancyService.scopeOf(actor)`, `.inTenant(scope, fn)`                                                                                                                 |
| Authorization | Implemented                                                                                                                                                                                          | `@RequireRoles(...)`, `@AnyAuthenticated()`, `evaluateRouteAccess`                                                                                                      |
| Audit trail   | Implemented; written by every state change (transactions, repayments, reports, alerts, recommendations, milestones, organizations, memberships, invitations); sealed and exported (ADR-039, ADR-042) | `AuditTrailService.record(tx, scope, …)`, `.verify(scope)`                                                                                                              |
| Organizations | Implemented                                                                                                                                                                                          | `MembershipService.asMember(actor, fn)`; `/v1/me`, `/v1/organizations…`                                                                                                 |
| Invitations   | Implemented                                                                                                                                                                                          | `Invitation` aggregate, `IInvitationRepository` (ADR-025); `/v1/invitations/*`                                                                                          |
| Transactions  | Implemented                                                                                                                                                                                          | `Transaction` aggregate, `Money`, `ITransactionRepository` (ADR-025); `/v1/transactions…`, `/v1/portfolio/exposure`, `/v1/book/exposure`; `visibleTransactions(member)` |
| Monitoring    | Implemented                                                                                                                                                                                          | Reports, findings, evidence, review and publication (ADR-026); `/v1/reports…`                                                                                           |
| Alerts        | Implemented                                                                                                                                                                                          | Risk alerts, rules, recommendations (ADR-027, ADR-032); `/v1/alerts…`, `/v1/recommendations…`                                                                           |
| Market        | Implemented                                                                                                                                                                                          | Price series, valuation, exposure (ADR-028); `/v1/market…`, `/v1/transactions/:id/market`                                                                               |
| Milestones    | Implemented                                                                                                                                                                                          | Milestones and their computed progress (ADR-030); `/v1/milestones…`                                                                                                     |
| Activity      | Implemented                                                                                                                                                                                          | Party-visible history from the audit trail (ADR-032); `/v1/transactions/:id/activity`                                                                                   |
| Notifications | Implemented                                                                                                                                                                                          | Alert-email preferences (ADR-041); `/v1/me/notifications`                                                                                                               |

Inside each module (ADR-025, ADR-029): `domain/` (aggregates, value objects, repository
interfaces), `application/` (one handler per use case under `use-cases/{commands,queries}/<name>/`,
plus ports and shared helpers), `infrastructure/` (repositories and SQL read models under
`persistence/`, adapters) and `presentation/http/` (controllers, guards, decorators). A controller
parses input with the zod contract, calls one handler and shapes the response.

Module rules that are **enforced** (`pnpm boundaries`):

- Apps never import other apps.
- Backend code never imports frontend packages.
- Domain code imports no framework, ORM, infrastructure, application or presentation code
  (`domain-is-pure`).
- Feature-module controllers never import storage: no repository, read model, `@ark-prudent/database` or Prisma
  (`controllers-call-use-cases`).
- Use cases never import the HTTP layer or Express (`use-cases-not-http`).
- A module root holds only its `<module>.module.ts` (`module-root-holds-only-the-module`).

## Data model (implemented tables)

The table below covers the platform and transaction core. Also implemented, each with row-level
security: `monitoring_reports`, `monitoring_evidence`, `monitoring_report_returns` (ADR-026);
`risk_alerts`, `risk_alert_observations`, `recommendations` (ADR-027); `audit_seals` (ADR-039);
`notification_preferences` (ADR-041); and `invitations` (ADR-013). Without row-level security,
isolated by role grants instead: `rate_limit_buckets` (ADR-013; swept since ADR-036) and the four
`auth_*` tables, reachable only by the `prudent_auth` role (ADR-036). See `packages/database/prisma/migrations/`.

| Table                       | Purpose                                                                                                                                          | Row-level security                                                                                                                                                               | Runtime grants                                                                                                                                                                                                      |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `tenants`                   | Tenant registry                                                                                                                                  | app: own row only                                                                                                                                                                | app: select, insert, update                                                                                                                                                                                         |
| `idempotency_records`       | Idempotency keys and stored responses                                                                                                            | app: tenant                                                                                                                                                                      | app: select, insert, update                                                                                                                                                                                         |
| `outbox_events`             | Transactional outbox                                                                                                                             | app: tenant (insert only); worker: all                                                                                                                                           | app: insert; worker: select, update                                                                                                                                                                                 |
| `inbox_receipts`            | Consumer deduplication                                                                                                                           | —                                                                                                                                                                                | worker: select, insert                                                                                                                                                                                              |
| `audit_chain_heads`         | Per-tenant chain head (lock and sequence)                                                                                                        | app: tenant                                                                                                                                                                      | app: select, insert, update                                                                                                                                                                                         |
| `audit_events`              | Append-only audit chain                                                                                                                          | app: insert in the tenant; read — Prudent (and tenant-only contexts) every entry, an investor or investee only party activity on transactions it can see (ADR-032); worker: read | app: select, insert; worker: select. **UPDATE, DELETE and TRUNCATE refused by trigger for every role**                                                                                                              |
| `organizations`             | Prudent, investors and investees (`type`): name, CAC registration, tax ID, address, contact, commodities, verification outcome, status (ADR-031) | app: the tenant before a membership is resolved; then Prudent all, members their own and counterparties; create and edit by Prudent, contact by own members                      | app: select, insert, update. One per CAC registration and per name; identity and type immutable; archived never changes; archive refused while principal is outstanding; DELETE/TRUNCATE refused                    |
| `users`                     | One per person; `external_id` = the token's `sub`                                                                                                | app: read tenant; write Prudent context only                                                                                                                                     | app: select, insert, update                                                                                                                                                                                         |
| `organization_memberships`  | User → one organization, role, status (active, suspended, ended), window, who changed the status and why (ADR-032)                               | app: read tenant; write Prudent context only                                                                                                                                     | app: select, insert, update. Person, organization and start immutable; ended is final; the window closes only by ending; the last active Prudent administrator cannot be suspended, ended or demoted (locked count) |
| `transactions`              | One investee, one financing investor, kobo amounts                                                                                               | app: tenant **and** organization (`record_access`); writes Prudent only                                                                                                          | app: select, insert, update. Parties immutable; capital cannot fall below repaid (trigger)                                                                                                                          |
| `transaction_access_grants` | An investor's contractual access to a transaction                                                                                                | app: tenant and organization; writes Prudent only                                                                                                                                | app: select, insert, update. Cannot end while principal is outstanding (trigger)                                                                                                                                    |
| `transaction_amendments`    | Corrections and amendments to a transaction's terms, each changed term old and new (ADR-031)                                                     | app: read via `transactions`; write Prudent only                                                                                                                                 | app: select, insert. Numbered without gaps; a term change without one is refused at commit (deferred trigger); append-only                                                                                          |
| `principal_repayments`      | Append-only repayment ledger; a reversal is a negative compensating row (ADR-034)                                                                | app: tenant and organization; writes Prudent only                                                                                                                                | app: select, insert. Over-repayment refused under a row lock; UPDATE/DELETE/TRUNCATE refused (trigger)                                                                                                              |
| `milestones`                | Agreed targets on a transaction (ADR-030): procurement volume, cumulative repayment, or activity                                                 | app: tenant and organization (via `transactions`); writes Prudent only                                                                                                           | app: select, insert, update. Target fits kind; due within the term; achieved only from a published report; final once achieved or cancelled; DELETE/TRUNCATE refused (trigger)                                      |
| `price_series`              | Price catalogue (ADR-028): source, unit, cadence, origin, basis                                                                                  | none — global reference data                                                                                                                                                     | app: select; worker: select, update of the four fetch-status columns only                                                                                                                                           |
| `price_observations`        | One value per series and period, with revisions                                                                                                  | none — global reference data                                                                                                                                                     | app: select; worker: select, insert. Origin guard and UPDATE/DELETE/TRUNCATE refused (trigger)                                                                                                                      |
