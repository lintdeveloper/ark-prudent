# Changelog

All notable changes to ARK Prudent. Each release is written **before** it is tagged
([ADR-022](docs/adrs/ADR-022-session-based-delivery-workflow.md)). Versions follow SemVer; nothing
is released yet.

## [Unreleased]

### S1/session-5: organizations, transactions, repayments and exposure

- **Audit trail renamed** from `evidence_*` to `audit_*` by a new migration (the earlier ones are
  unchanged); `EvidenceService` is now `AuditTrailService`. "Evidence" is free for monitoring evidence.
- **Monitoring domain, first milestone (ADR-023):** organizations (Prudent, investor, investee),
  users, memberships, transactions, investor access grants and an append-only principal repayment
  ledger. Money is integer kobo.
- **Access:** token `sub` (stored as `users.external_id`, exposed as `externalId`) → user → membership → organization, resolved from the database on every
  request; client-supplied organization ids are never used. Explicit query predicates plus
  record-level RLS. An investee cannot end its investor's access while principal is outstanding.
- **APIs:** `/v1/me`, `/v1/organizations`, `/v1/transactions` (create, list, get, access grants,
  repayments), `/v1/portfolio/exposure`, `/v1/book/exposure`.
- **Sample data:** `pnpm db:seed` loads the assessment's book (exposure ₦80m / ₦50m / ₦50m; Investor A
  ₦130m, Investor B ₦50m; book ₦180m).
- **Renamed `subject` to `externalId`** (column `users.external_id`, migration
  `20261225130000_user_external_id`): the identity provider's id for a person. The dev token request
  now takes `externalId`; `GET /v1/identity/me` reports `externalId`; `GET /v1/me` no longer exposes
  it at all (clients use our `user.id`). The token's own `sub` claim is unchanged.
- **CI:** `workflow_dispatch` added; README no longer claims there is no remote.
- **Review hardening** (migration `20261225120000_review_hardening`): directory tables can only be
  written from a Prudent context (an investee could previously promote itself or suspend its
  investor); access ends only by status, with the ender checked against the grant's tenant; capital
  cannot reopen an obligation whose access has ended; a grant takes effect at creation, not at the
  start date; zero or out-of-range money is a 400, not a 500; concurrent duplicate creates give a 409;
  exposure routes check the organization kind; re-seeding is a no-op after repayments.
- Tests: 23 new integration tests (as the runtime role) and 24 new e2e tests.

### S1/session-4: scope cleanup to Prudent Monitoring

- The repository now describes one product: **Prudent Monitoring**, as defined by the Ark
  assessment (`docs/product/ark-assessment.md`, ADR-020 Accepted).
- Removed components that served an earlier, out-of-scope framing: the rule-engine port and its
  deny-all placeholder, the execution-gate and action-digest rules, the vote-and-quorum rules, the
  decision-outcome contract, the agent actor kind and the acting-agent claim, and the earlier
  research folder (ADR-012 Withdrawn).
- Roles realigned to the assessment: `prudent_admin`, `prudent_analyst`, `prudent_verifier`,
  `investor`, `investee`.
- Docs, ADRs, `AGENTS.md`, README and package descriptions rewritten to the product. The hash chain
  is described as the audit trail (ADR-010).
- No product features added.

### S1/session-2: standalone project and delivery workflow

- Decisions moved to one ADR per file under `docs/adrs/`, with `ADR-SEQUENCE.md` as the canonical
  register. Statuses restated in the register's vocabulary.
- ADR-022: session branches (`main` ← `develop` ← `S{n}/session-{m}-{slug}`), gradual commits,
  ADR status discipline, changelog-before-tag.
- Links to the never-written research documents 17, 18 and 20 become plain text.
- `AGENTS.md` gains the workflow; CI runs on pushes to `develop`.

### S1/session-1: repository foundation

- pnpm + Turborepo monorepo: `prudent-platform` (NestJS API), `prudent-worker` (no HTTP), and three
  Next.js portals, each independently buildable and deployable.
- Shared packages: contracts, validation, auth, database, api-client, ui, typescript-config,
  eslint-config.
- PostgreSQL foundation: row-level security with unprivileged runtime roles, an append-only
  hash-chained evidence log, a transactional outbox with a leased relay and inbox, and idempotency
  records.
- API foundation: authentication by default, default-deny authorization, problem details,
  correlation ids, health, OpenAPI. (Session 1 also included rule-engine and approval scaffolding,
  removed in session 4 as out of scope.)
- Development token issuer (`POST /dev/auth/token`, development and test only).
- Per-service dev commands (`pnpm dev:api`, `dev:worker`, `dev:admin`, `dev:investor`,
  `dev:investee`).
- Unit, integration and e2e suites; dependency-cruiser boundary rules; CI workflow (not yet run on
  GitHub); Dockerfiles; architecture, API, security and development docs; `AGENTS.md` and
  `CLAUDE.md`.
