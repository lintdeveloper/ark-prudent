# ARK Prudent

**Prudent Monitoring: transaction monitoring and portfolio intelligence.** Prudent independently monitors the commercial transactions that investors finance (agriculture, commodities, mining, general commerce): it verifies what happened, publishes monitoring reports, raises risk alerts, and tracks repayments and outstanding exposure. Three portals serve the three parties: Prudent staff, investors and investees.

The scope is defined by [the Ark assessment](docs/product/ark-assessment.md).

> **Status: the backend is built; the portal screens are not.** The foundation (five applications, tenant isolation, audit trail, outbox, tests); organizations, memberships, transactions, investor access grants, principal repayments and exposure; monitoring reports with evidence and four-eyes publication; risk alerts and recommendations; commodity prices; milestones; activity history; and closing a transaction, after which its investor keeps read-only access (ADR-033). Record-level access is enforced in the API and by row-level security. **Not built yet:** the portal screens. See [Status](#status).

## Repository

```
ark-prudent/
├── apps/
│   ├── prudent-platform/       NestJS API: identity, tenancy, authorization, audit trail, the monitoring domain
│   ├── prudent-worker/         NestJS application context (no HTTP): outbox relay, consumers, retries
│   ├── prudent-admin-portal/   Next.js: Prudent management portal
│   ├── investor-portal/        Next.js
│   └── investee-portal/        Next.js
├── packages/
│   ├── contracts/              Wire contracts: health, response envelope and error codes, auth, event envelope, canonical JSON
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

| Area                                                                                       | State                                                                                                                                                                               |
| ------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Workspace, Turborepo pipeline, configs, CI workflow                                        | Built. The repository is on GitHub (private). The workflow runs on every pull request to `develop` and can be started by hand (`workflow_dispatch`); it passed on PR #11 and PR #12 |
| prudent-platform bootstrap: config, logging, errors, correlation, health, OpenAPI, guards  | Built and e2e-tested                                                                                                                                                                |
| prudent-worker: relay, retries, dead-letter, inbox, heartbeat, graceful drain              | Built and e2e-tested. No consumers yet                                                                                                                                              |
| Three portals: shell, API status, health, standalone output                                | Built and e2e-tested. No product screens, no auth                                                                                                                                   |
| Tenant isolation, roles, outbox, idempotency, audit trail (database)                       | Built and integration-tested; guards proven by injection                                                                                                                            |
| Hosting, telemetry backend, API contract style                                             | **Awaiting approval** (ADR-019, ADR-017, ADR-014). Authentication (ADR-013) and the API side of portal sessions (ADR-018) are accepted and built                                    |
| Organizations, memberships, transactions, access grants, repayments, exposure (API)        | Built in S1/session-5 (ADR-023); integration- and e2e-tested, access layers proven by injection. Sample book: `pnpm db:seed`                                                        |
| Monitoring reports, evidence, alerts, recommendations, commodity prices, milestones (API)  | Built in S1/session-10 to S1/session-16 (ADR-026, ADR-027, ADR-028, ADR-030, ADR-031, ADR-032); integration- and e2e-tested                                                         |
| Transaction closure and the investor's historical access (API)                             | Built in S1/session-17 (ADR-033); integration- and e2e-tested, guards proven by injection                                                                                           |
| Repayment reversal by compensating entry (API)                                             | Built in S1/session-18 (ADR-034), merged to develop (PR #15); integration- and e2e-tested, guards proven by injection                                                               |
| Typed API client, SQL keyset paging, tenant-safe references                                | Built in S1/session-19 (ADR-035), merged to develop (PR #16); unit-, integration- and e2e-tested, proven by injection                                                               |
| Security residual closure: auth-role isolation, account lifecycle, reset limits, transport | Built in S1/session-21 (ADR-036, ADR-037), merged to develop (PR #18); unit-, integration- and e2e-tested, proven by injection. Deployment-dependent parts await ADR-019            |
| Portal screens                                                                             | **Not built**                                                                                                                                                                       |
