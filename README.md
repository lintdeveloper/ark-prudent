# ARK Prudent

**Prudent Monitoring: transaction monitoring and portfolio intelligence.** Prudent independently monitors the commercial transactions that investors finance (agriculture, commodities, mining, general commerce): it verifies what happened, publishes monitoring reports, raises risk alerts, and tracks repayments and outstanding exposure. Three portals serve the three parties: Prudent staff, investors and investees.

The scope is defined by [the Ark assessment](docs/product/ark-assessment.md).

> **Status: engineering foundation.** The workspace, five applications, shared packages, database foundations (tenant isolation, audit trail, outbox, inbox, idempotency), tests and CI are in place and verified. **The monitoring domain is not built yet**: transactions, monitoring reports, evidence uploads, repayments, risk alerts and commodity prices. See [Status](#status).

## Repository

```
ark-prudent/
├── apps/
│   ├── prudent-platform/       NestJS API: identity, tenancy, authorization, audit trail (monitoring domain to come)
│   ├── prudent-worker/         NestJS application context (no HTTP): outbox relay, consumers, retries
│   ├── prudent-admin-portal/   Next.js: Prudent management portal
│   ├── investor-portal/        Next.js
│   └── investee-portal/        Next.js
├── packages/
│   ├── contracts/              Wire contracts: health, problem details, event envelope, canonical JSON
│   ├── api-client/             Typed client the portals use to call prudent-platform
│   ├── auth/                   Token verification into a branded ActorContext; roles; audiences
│   ├── validation/             Boot-time env validation (never echoes values); APP_ENV allowlist
│   ├── database/               Prisma schema + migrations; RLS tenant tx, outbox, inbox, idempotency, audit trail
│   ├── ui/                     Shared React primitives for the portals
│   ├── typescript-config/      tsconfig presets
│   └── eslint-config/          ESLint flat configs
├── tests/
│   ├── integration/            Real PostgreSQL: RLS, grants, audit trail, outbox, idempotency
│   └── e2e/                    Built apps as processes: API, worker, each portal standalone
├── infrastructure/
│   ├── docker/                 Dockerfile.backend, Dockerfile.portal, Postgres role init
│   └── deployment/             Per-app deployment artefacts and targets
├── docs/                       architecture/ · api/ · security/ · development/
├── docker-compose.yml          Local PostgreSQL only
├── turbo.json · pnpm-workspace.yaml · tsconfig.base.json · .dependency-cruiser.cjs
└── .github/workflows/ci.yml
```

`packages/database` and `.dependency-cruiser.cjs` were added to the confirmed structure. `infrastructure/monitoring/` was deliberately **not** created, because nothing exists to put in it yet. Reasons: [architecture-decisions.md](docs/architecture/architecture-decisions.md) ADR-006 and ADR-017.

## Quick start

```bash
pnpm install
cp .env.example .env            # then copy each apps/*/.env.example (see docs/development/local-setup.md)
pnpm infra:up                   # PostgreSQL 17 on 127.0.0.1:5434
pnpm db:migrate
pnpm build
pnpm dev                        # API :3100 · admin :3101 · investor :3102 · investee :3103 · worker
# or one service per terminal:
pnpm dev:api · pnpm dev:worker · pnpm dev:admin · pnpm dev:investor · pnpm dev:investee
```

|                                 |                                                                          |
| ------------------------------- | ------------------------------------------------------------------------ |
| Unit tests                      | `pnpm test`                                                              |
| Integration (needs DB)          | `pnpm test:integration`                                                  |
| End-to-end (needs DB and build) | `pnpm test:e2e`                                                          |
| Static checks                   | `pnpm lint` · `pnpm typecheck` · `pnpm boundaries` · `pnpm format:check` |
| One app                         | `pnpm --filter <app> dev` · `pnpm turbo run build --filter=<app>`        |

## Documentation

|                                                                                                                       |                                                                               |
| --------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| [System overview](docs/architecture/system-overview.md)                                                               | What exists, with diagrams                                                    |
| [Application boundaries](docs/architecture/application-boundaries.md)                                                 | What each app owns; independence rules                                        |
| [Dependency map](docs/architecture/dependency-map.md)                                                                 | Package graph and enforced rules                                              |
| [Architecture decisions](docs/architecture/architecture-decisions.md) · [ADR register](docs/adrs/ADR-SEQUENCE.md)     | One ADR per decision: approved, built, **awaiting approval**                  |
| [Workflow](docs/adrs/ADR-022-session-based-delivery-workflow.md) · [Changelog](CHANGELOG.md) · [AGENTS.md](AGENTS.md) | Session branches, gradual commits, ADRs, releases; guidance for coding agents |
| [External architecture review](docs/architecture/external-architecture-review.md)                                     | The architecture checked against primary sources                              |
| [Local setup](docs/development/local-setup.md) · [Monorepo workflows](docs/development/monorepo-workflows.md)         | Running and changing the repo                                                 |
| [API overview](docs/api/api-overview.md)                                                                              | Endpoints and conventions                                                     |
| [Security foundation](docs/security/security-foundation.md)                                                           | Implemented controls and gaps                                                 |
| [Product scope](docs/product/ark-assessment.md)                                                                       | The Ark assessment: requirements, sample data, workflow, acceptance checks    |

## Status

| Area                                                                                      | State                                                                                                                                  |
| ----------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| Workspace, Turborepo pipeline, configs, CI workflow                                       | Built. The CI workflow is written but **not yet run on GitHub** (no remote)                                                            |
| prudent-platform bootstrap: config, logging, errors, correlation, health, OpenAPI, guards | Built and e2e-tested                                                                                                                   |
| prudent-worker: relay, retries, dead-letter, inbox, heartbeat, graceful drain             | Built and e2e-tested. No consumers yet                                                                                                 |
| Three portals: shell, API status, health, standalone output                               | Built and e2e-tested. No product screens, no auth                                                                                      |
| Tenant isolation, roles, outbox, idempotency, audit trail (database)                      | Built and integration-tested; guards proven by injection                                                                               |
| Identity provider, portal auth, hosting, telemetry backend, API contract style            | **Awaiting approval** (ADR-013, ADR-018, ADR-019, ADR-017, ADR-014)                                                                    |
| Monitoring domain: transactions, reports, evidence, repayments, alerts, commodity prices  | **Not built.** Next sessions, in the order of the [assessment workflow](docs/product/ark-assessment.md#6-required-end-to-end-workflow) |
