# ARK Prudent

**Prudent Monitoring: transaction monitoring and portfolio intelligence.** Prudent independently monitors the commercial transactions that investors finance (agriculture, commodities, mining, general commerce): it verifies what happened, publishes monitoring reports, raises risk alerts, and tracks repayments and outstanding exposure. Three portals serve the three parties: Prudent staff, investors and investees.

The scope is defined by [the Ark assessment](docs/product/ark-assessment.md).

> **Status: the product is built, and an assessment demo is live.** The API, the worker and all three
> portals are built, and every workflow in the assessment runs through the portals against the API: from
> creating a transaction on an investee's behalf, through monitoring reports with evidence and four-eyes
> publication, to automatic alerts, recommendations, repayments and closure. Record-level access is
> enforced in the API and by PostgreSQL row-level security. The demo runs on a single host; it is **not**
> a production deployment. See [Live demo](#live-demo) and [Status](#status).

## Live demo

|               |                                              |                                                                                                                                                                                       |
| ------------- | -------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Prudent       | https://admin.arkprudent.duckdns.org         | Prudent staff (admin, analyst, verifier)                                                                                                                                              |
| Investor      | https://investor.arkprudent.duckdns.org      | Investor A, Investor B                                                                                                                                                                |
| Investee      | https://investee.arkprudent.duckdns.org      | Alpha Commodities, Horizon Trading, Meridian Minerals                                                                                                                                 |
| API           | https://api.arkprudent.duckdns.org           | `/health/ready`; the OpenAPI document (`/docs`) is off on the demo and refused in production                                                                                          |
| API reference | https://lintdeveloper.github.io/ark-prudent/ | Swagger UI over [`docs/api/openapi.json`](docs/api/openapi.json), generated from the code ([ADR-043](docs/adrs/ADR-043-openapi-reference-generated-and-published-on-github-pages.md)) |

- **Sign-in:** the accounts and their passwords are given with the submission, not in this repository.
  Each account signs in only on its own portal; the other two refuse it.
- **Sample data:** the assessment's three transactions (§5), with a monitoring history written through
  the API as the seeded people (`pnpm db:story`): published, returned and corrected reports with
  evidence, Alpha's procurement-shortfall alert raised automatically on publication, recommendations
  and the investee's response, milestones, and market prices with their sources. As seeded, Investor A's
  outstanding exposure is ₦130m and Investor B's ₦50m, computed from capital and repayments.
- **Check it yourself:** `pnpm demo:check` signs every account in through the portals' own forms against
  any deployment and checks admission and investor isolation. How the demo is deployed:
  [single-host runbook](infrastructure/deployment/single-host/README.md).

## Repository

```
ark-prudent/
├── apps/
│   ├── prudent-platform/       NestJS API: identity, tenancy, authorization, audit trail, the monitoring domain
│   ├── prudent-worker/         NestJS application context (no HTTP): outbox relay, emails, market prices, audit seals
│   ├── prudent-admin-portal/   Next.js: Prudent management portal
│   ├── investor-portal/        Next.js: the investor's portfolio
│   └── investee-portal/        Next.js: the investee's own records
├── packages/
│   ├── contracts/              Wire contracts: health, response envelope and error codes, auth, event envelope, canonical JSON
│   ├── api-client/             Typed client the portals use to call prudent-platform
│   ├── auth/                   ActorContext, roles, opaque session tokens, password hashing
│   ├── validation/             Boot-time env validation (never echoes values); APP_ENV allowlist
│   ├── database/               Prisma schema + migrations; RLS tenant tx, outbox, inbox, idempotency, audit trail
│   ├── ui/                     Design-system components for the portals
│   ├── portal-kit/             The portals' screens, sessions, admission and API data source
│   ├── market-data/            Commodity price sources (IMF, CBN, open.er-api) and the price catalogue
│   ├── telemetry/              OpenTelemetry traces and metrics, off unless configured
│   ├── typescript-config/      tsconfig presets
│   └── eslint-config/          ESLint flat configs
├── tools/
│   └── sample-history/         `pnpm db:story`: the demo's monitoring history, written through the API
├── tests/
│   ├── integration/            Real PostgreSQL: RLS, grants, audit trail, outbox, idempotency
│   └── e2e/                    Built apps as processes: API, worker, each portal standalone
├── infrastructure/
│   ├── docker/                 Dockerfile.backend, Dockerfile.portal, Dockerfile.tools, Postgres role init
│   └── deployment/             single-host/: the assessment demo (Compose behind Traefik)
├── docs/                       product/ · adrs/ · architecture/ · api/ · security/ · development/
├── docker-compose.yml          Local PostgreSQL, Mailpit (email) and an S3 mock (evidence)
├── turbo.json · pnpm-workspace.yaml · tsconfig.base.json · .dependency-cruiser.cjs
└── .github/workflows/          ci.yml · supply-chain.yml
```

`packages/database` and `.dependency-cruiser.cjs` were added to the confirmed structure. `infrastructure/monitoring/` was deliberately **not** created, because nothing exists to put in it yet. Reasons: [architecture-decisions.md](docs/architecture/architecture-decisions.md) ADR-006 and ADR-017.

## Quick start

```bash
pnpm install
cp .env.example .env            # then copy each apps/*/.env.example (see docs/development/local-setup.md)
pnpm infra:up                   # PostgreSQL 17 on 127.0.0.1:5434
pnpm db:migrate
pnpm db:seed                    # the assessment's sample data; accounts sign in with SEED_PASSWORD
pnpm build
pnpm db:story                   # with the API running: the sample monitoring history
pnpm dev                        # API :3100 · admin :3101 · investor :3102 · investee :3103 · worker
# or one service per terminal:
pnpm dev:api · pnpm dev:worker · pnpm dev:admin · pnpm dev:investor · pnpm dev:investee
```

|                                      |                                                                          |
| ------------------------------------ | ------------------------------------------------------------------------ |
| Unit tests                           | `pnpm test`                                                              |
| Integration (needs DB)               | `pnpm test:integration`                                                  |
| End-to-end (needs DB and build)      | `pnpm test:e2e`                                                          |
| Static checks                        | `pnpm lint` · `pnpm typecheck` · `pnpm boundaries` · `pnpm format:check` |
| Documentation check                  | `pnpm docs:check`                                                        |
| A deployment's sign-in and isolation | `pnpm demo:check`                                                        |
| One app                              | `pnpm --filter <app> dev` · `pnpm turbo run build --filter=<app>`        |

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
| [API overview](docs/api/api-overview.md) · [API reference](https://lintdeveloper.github.io/ark-prudent/)              | Endpoints and conventions; the generated OpenAPI 3.1 reference                |
| [Security foundation](docs/security/security-foundation.md)                                                           | Implemented controls and gaps                                                 |
| [Product scope](docs/product/ark-assessment.md)                                                                       | The Ark assessment: requirements, sample data, workflow, acceptance checks    |

How the build was planned and tracked: the [Linear delivery summary](https://linear.app/ark-prudent/document/prudent-monitoring-how-the-work-was-planned-and-delivered-43a93eb73148)
lists the eight projects and the issue for each session (one issue, branch and pull request per session).

## Status

Three things are kept apart below: what is **built** in this repository, what the **assessment demo**
runs, and what still needs a **production** decision.

| Area                                                                                                                  | State                                                                                                                                                                                            |
| --------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Organizations, memberships, transactions, investor access grants, repayments, exposure                                | Built (S1/session-5, ADR-023); calculated, never stored                                                                                                                                          |
| Monitoring reports, findings, evidence, four-eyes publication, corrections                                            | Built (S1/session-10 to 26; ADR-026)                                                                                                                                                             |
| Risk alerts (procurement shortfall, adverse price, overdue milestone, manual) and recommendations                     | Built (ADR-027, ADR-032); shortfall raised automatically on publication                                                                                                                          |
| Commodity prices: IMF, CBN and a secondary FX source; sesame simulated and labelled so                                | Built (ADR-028); prices with source, currency, unit, retrieval time and freshness                                                                                                                |
| Milestones; transaction amendments and corrections with old and new values; closure; repayment reversal               | Built (ADR-030, ADR-031, ADR-033, ADR-034)                                                                                                                                                       |
| Three portals: sign-in, per-portal admission, every screen the API supports                                           | Built (S1/session-22 to 33; ADR-018). The sample-book mode was retired in session 25                                                                                                             |
| Activity history; hash-chained audit trail, sealed, verified and exported for offline checking                        | Built (ADR-010, ADR-039, ADR-042)                                                                                                                                                                |
| Risk alerts by email, opt-in per person                                                                               | Built (S1/session-42, ADR-041)                                                                                                                                                                   |
| Security: auth-role isolation, rate limits, body limits, `Idempotency-Key`, portal CSP, dependency and image scanning | Built (ADR-013, ADR-036 to ADR-040; S1/session-34, 35, 39, 41)                                                                                                                                   |
| OpenTelemetry traces and metrics                                                                                      | Built (ADR-017), off unless an OTLP endpoint is set; no telemetry backend chosen                                                                                                                 |
| CI                                                                                                                    | Runs on every pull request and on pushes to `main` and `develop`                                                                                                                                 |
| **Assessment demo**                                                                                                   | Running at the URLs above since S1/session-40 (PR #90; ADR-019 amended): one host, Docker Compose behind Traefik, TLS PostgreSQL, HSTS, email through Brevo, evidence in object storage          |
| **Production**                                                                                                        | **Not deployed.** Open: the hosting target (ADR-019), backups and failover, data residency, a domain of our own, a secret manager, a telemetry backend, and two-factor sign-in for Prudent staff |
| Technical document and walkthrough video                                                                              | In progress for the submission                                                                                                                                                                   |
