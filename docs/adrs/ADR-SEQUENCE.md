# ADR register (canonical)

Every architectural decision, in sequence. **Update the row and the compact-log line in the same
commit as the ADR's Status line.** The process is in [README.md](README.md) and
[ADR-022](ADR-022-session-based-delivery-workflow.md).

| ADR                                                                               | Decision                                                                                                            | Status                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| --------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [ADR-001](ADR-001-pnpm-workspaces-with-turborepo.md)                              | pnpm workspaces with Turborepo                                                                                      | Accepted — confirmed by the project brief; built in S1/session-1                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| [ADR-002](ADR-002-five-independent-applications.md)                               | Five independently buildable and deployable applications                                                            | Accepted — confirmed by the project brief; built in S1/session-1                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| [ADR-003](ADR-003-one-modular-backend-not-microservices.md)                       | One modular backend, not microservices                                                                              | Accepted — confirmed by the project brief; built in S1/session-1                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| [ADR-004](ADR-004-worker-as-independent-application-context.md)                   | The worker is a Nest application context with an independent lifecycle                                              | Accepted — built in S1/session-1                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| [ADR-005](ADR-005-postgresql-17-prisma-7-pinned.md)                               | PostgreSQL 17 with Prisma 7.10 (pinned)                                                                             | Accepted — built in S1/session-1, including the Prisma 7 pin; Prisma 8 is a planned migration, not a version bump                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| [ADR-006](ADR-006-shared-database-package.md)                                     | Add `packages/database` (a deviation from the confirmed tree)                                                       | Accepted — built in S1/session-1 (an accepted deviation from the confirmed tree)                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| [ADR-007](ADR-007-tenant-isolation-row-level-security.md)                         | Tenant isolation is row-level security, separate roles and a transaction-local tenant                               | Accepted — built in S1/session-1; amended by ADR-023, ADR-036 and ADR-037                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| [ADR-008](ADR-008-transactional-outbox-leased-relay-inbox.md)                     | Transactional outbox in Postgres, a leased `SKIP LOCKED` relay and an inbox                                         | Accepted — built in S1/session-1                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| [ADR-009](ADR-009-idempotency-semantics-in-the-persistence-layer.md)              | Idempotency semantics in the persistence layer                                                                      | Accepted — persistence layer S1/session-1; business-reference writes S1/session-5; `Idempotency-Key` on the five money writes S1/session-34 (ARK-36); running in the assessment demo, not in production                                                                                                                                                                                                                                                                                                                                                        |
| [ADR-010](ADR-010-audit-trail-hash-chain.md)                                      | The audit trail is a per-tenant hash chain, written in the same transaction and append-only                         | Accepted — built in S1/session-1; renamed to `audit_*` and first written to in S1/session-5; accepted by the owner in S1/session-31; running in the assessment demo, not in production; amended by ADR-032; portal screen S1/session-31; amended by ADR-039 (sealing)                                                                                                                                                                                                                                                                                          |
| [ADR-011](ADR-011-temporal-deferred.md)                                           | No workflow engine (Temporal deferred)                                                                              | Proposed — nothing built, deferred by design                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| [ADR-012](ADR-012-general-rule-engine-withdrawn.md)                               | General-purpose rule engine (withdrawn)                                                                             | Withdrawn — out of scope, removed in S1/session-4                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| [ADR-013](ADR-013-identity-provider-and-token-profile.md)                         | Authentication is Better Auth inside the API, with server-side sessions                                             | Accepted — built in S1/session-6; running in the assessment demo, not in production; amended by ADR-036                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| [ADR-014](ADR-014-api-contract-style.md)                                          | API contract style                                                                                                  | Requires approval — code-first OpenAPI in place meanwhile; amended by ADR-043                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| [ADR-015](ADR-015-typescript-6-0-not-7.md)                                        | TypeScript 6.0 (not 7)                                                                                              | Accepted — applied in S1/session-1                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| [ADR-016](ADR-016-configuration.md)                                               | Configuration                                                                                                       | Accepted — built in S1/session-1; amended by ADR-037                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| [ADR-017](ADR-017-observability.md)                                               | Observability                                                                                                       | Accepted — logs and correlation built in S1/session-1; OpenTelemetry traces and metrics built in S1/session-43 (ARK-41), exported only when a collector is configured; the telemetry backend still requires approval, so telemetry is off in every deployment                                                                                                                                                                                                                                                                                                  |
| [ADR-018](ADR-018-portal-authentication-and-session-model.md)                     | Portal authentication, invitations and the session model                                                            | Accepted — API S1/session-6; portals S1/session-22 (#64); on the API S1/session-24 (#68); sample book retired S1/session-25 (#77); reports complete S1/session-26 (#78); alerts and recommendations S1/session-27 (#79); milestones S1/session-28 (#80); transactions complete S1/session-29 (#81); organisations and team S1/session-30 (#82); market exposure and the audit trail S1/session-31 (#83); demo credentials S1/session-32 (#84); lists paged and the portals' acceptance proven S1/session-33; running in the assessment demo, not in production |
| [ADR-019](ADR-019-hosting-targets.md)                                             | Hosting targets                                                                                                     | Requires approval for production — the assessment demo runs on one host behind an existing Traefik (S1/session-40, `infrastructure/deployment/single-host`); the production target is still open                                                                                                                                                                                                                                                                                                                                                               |
| [ADR-020](ADR-020-product-scope-prudent-monitoring.md)                            | Product scope is Prudent Monitoring, as defined by the Ark assessment                                               | Accepted — resolved in S1/session-4                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| [ADR-021](ADR-021-proof-over-assertion.md)                                        | Engineering practices: proof over assertion                                                                         | Accepted — applied since S1/session-1                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| [ADR-022](ADR-022-session-based-delivery-workflow.md)                             | Session-based delivery: branches, gradual commits, ADRs and a changelog                                             | Accepted — adopted in S1/session-2                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| [ADR-023](ADR-023-organizations-memberships-and-record-level-access.md)           | Organizations, memberships and record-level access inside a tenant                                                  | Accepted — built in S1/session-5, amended in S1/session-7, accepted by the owner in S1/session-9; running in the assessment demo, not in production; amended by ADR-032, ADR-033 and ADR-036                                                                                                                                                                                                                                                                                                                                                                   |
| [ADR-024](ADR-024-api-response-envelope-and-money-on-the-wire.md)                 | API response envelope, errors and money on the wire                                                                 | Accepted — built in S1/session-6; running in the assessment demo, not in production                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| [ADR-025](ADR-025-tactical-domain-model.md)                                       | Value objects, aggregates and repositories where the business rules live                                            | Accepted — built in S1/session-8 for transactions, repayments, invitations and membership; running in the assessment demo, not in production; amended by ADR-029 (§5 and §10)                                                                                                                                                                                                                                                                                                                                                                                  |
| [ADR-026](ADR-026-monitoring-reports-evidence-and-four-eyes.md)                   | Monitoring reports are reviewed by a second person, never changed once published, and backed by hashed evidence     | Accepted — built in S1/session-10 and merged to develop (PR #5); running in the assessment demo, not in production; amended by ADR-032; `contributors` in the response (S1/session-23, PR #65)                                                                                                                                                                                                                                                                                                                                                                 |
| [ADR-027](ADR-027-risk-alerts-and-recommendations.md)                             | Risk alerts raised by published reports and resolved by a person; recommendations name who acts and by when         | Accepted — built in S1/session-11 and merged to develop (PR #6); portal screens S1/session-27; running in the assessment demo, not in production; amended by ADR-032; amended by ADR-041 (alert emails)                                                                                                                                                                                                                                                                                                                                                        |
| [ADR-028](ADR-028-commodity-prices-sources-freshness-and-valuation.md)            | Commodity prices from named public sources, origin and freshness on every value, valuation of verified stock        | Accepted — built in S1/session-12 and merged to develop (PR #7); portal screen S1/session-31; running in the assessment demo, not in production                                                                                                                                                                                                                                                                                                                                                                                                                |
| [ADR-029](ADR-029-use-case-handlers-and-the-http-layer.md)                        | One handler per use case, called by a thin HTTP layer, in four layers per module                                    | Accepted — built in S1/session-13 and merged to develop (PR #8); running in the assessment demo, not in production                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| [ADR-030](ADR-030-milestones.md)                                                  | Milestones are agreed targets, met only by verified facts                                                           | Accepted — built in S1/session-14 and merged to develop (PR #9); met-by-data not cancellable and portal screens S1/session-28; running in the assessment demo, not in production; amended by ADR-031                                                                                                                                                                                                                                                                                                                                                           |
| [ADR-031](ADR-031-organizations-and-transaction-amendments.md)                    | Organizations and transaction terms are records Prudent maintains, and every change is kept                         | Accepted — built in S1/session-15 and merged to develop (PR #10); portal screens: change terms and history S1/session-29, organisations S1/session-30; running in the assessment demo, not in production                                                                                                                                                                                                                                                                                                                                                       |
| [ADR-032](ADR-032-backend-gaps-before-the-portals.md)                             | Before the portals: people leave, history is readable, queues span the book, alerts beyond reports, evidence bucket | Accepted — built in S1/session-16; merged to develop (PR #11); portal screens (membership suspend, reactivate, end) S1/session-30; running in the assessment demo, not in production; gap 1 resolved by ADR-033; gaps 3 and 5 decided by ADR-035                                                                                                                                                                                                                                                                                                               |
| [ADR-033](ADR-033-transaction-closure-and-historical-access.md)                   | A transaction closes when nothing is owed or open, and its investor keeps reading it                                | Accepted — built in S1/session-17 and merged to develop (PR #13); hardened in S1/session-17.1; portal screens (close, the closed state, access) S1/session-29; running in the assessment demo, not in production; amended by ADR-034                                                                                                                                                                                                                                                                                                                           |
| [ADR-034](ADR-034-repayment-reversal.md)                                          | A repayment recorded in error is reversed by a compensating entry, never edited                                     | Accepted — built in S1/session-18 and merged to develop (PR #15); portal screen (reverse) S1/session-29; running in the assessment demo, not in production                                                                                                                                                                                                                                                                                                                                                                                                     |
| [ADR-035](ADR-035-backend-readiness-for-the-portals.md)                           | Portals build on a typed client, keyset paging and tenant-safe references                                           | Accepted — built in S1/session-19 and merged to develop (PR #16); running in the assessment demo, not in production                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| [ADR-036](ADR-036-authentication-tables-isolated-by-role.md)                      | The authentication tables are isolated by role; only active people get sessions or reset links                      | Accepted — built in S1/session-21 and merged to develop (PR #18); running in the assessment demo, not in production                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| [ADR-037](ADR-037-deployed-transport-secrets-and-migration-ownership.md)          | Deployed transport, secrets, non-superuser migrations and HSTS at the edge                                          | Accepted — provider-independent parts built in S1/session-21 and merged to develop (PR #18); running in the assessment demo, not in production; provider acceptance awaits ADR-019                                                                                                                                                                                                                                                                                                                                                                             |
| [ADR-038](ADR-038-request-body-limits-per-route-sized-from-the-contract.md)       | Request body limits per route, sized from the contract                                                              | Accepted — built in S1/session-35 (ARK-39); running in the assessment demo, not in production                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| [ADR-039](ADR-039-audit-trail-sealing-with-a-signing-key-outside-the-database.md) | Audit trail sealing with a signing key outside the database                                                         | Accepted — built in S1/session-36 (ARK-40); running in the assessment demo, not in production; amended by ADR-042 (offline export)                                                                                                                                                                                                                                                                                                                                                                                                                             |
| [ADR-040](ADR-040-dependency-advisories-gate-ci-and-an-sbom-per-app.md)           | Dependency advisories gate CI, and every build has an SBOM per app                                                  | Accepted — built in S1/session-37 (ARK-42); container image scanning added in S1/session-39                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| [ADR-041](ADR-041-risk-alerts-by-email-opt-in-per-person.md)                      | Risk alerts by email, opt-in per person, to exactly the people who may read the alert                               | Accepted — built in S1/session-42 (ARK-37); email only, no webhook; running in the assessment demo, not in production                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| [ADR-042](ADR-042-audit-export-verifiable-offline.md)                             | The audit trail is exported as a file an auditor verifies offline, with keys the auditor supplies                   | Accepted — built in S1/session-44; running in the assessment demo, not in production                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| [ADR-043](ADR-043-openapi-reference-generated-and-published-on-github-pages.md)   | The OpenAPI reference is generated from the code and published as a static page                                     | Accepted — built in S1/session-52; published on GitHub Pages, not served by the API in production                                                                                                                                                                                                                                                                                                                                                                                                                                                              |

## Compact log

- 2026-12-28 · S1/session-52 · ADR-043 Accepted (not merged): `tools/openapi` generates
  `docs/api/openapi.json` (OpenAPI 3.1) from the controllers, the Zod contracts and
  `api-overview.md`, fails on any disagreement between them, and a workflow publishes it as a
  Swagger UI page on GitHub Pages. `pnpm openapi:check` in CI. The API's `/docs` stays off in
  production. ADR-014 amended by it; its contract-style question stays open.
  Newest first; one line per change of status.

- 2026-12-27 · S1/session-46 · Status lines corrected for the assessment demo: ADR-009, 010, 013, 018,
  023 to 039, 041 and 042 said "not deployed", but the demo, deployed in S1/session-40 (PR #90) and
  redeployed from `develop` after #95, runs all of them. Each now reads "running in the assessment
  demo, not in production"; production hosting is still open (ADR-019).
- 2026-12-26 · S1/session-42 · ADR-041 Accepted (not merged): a risk alert raised by any source
  emails the people who turned alert emails on (default off, each person for themselves, from
  Notifications in the account menu) and whose organization can read it, decided by reading the
  alert as that organization through the API's own query. One outbox event per recipient, so a
  redelivery sends nothing; no amounts in the email, a link to the alert on the recipient's own
  portal. Email only; no webhook (ARK-37). ADR-027 amended by it.
- 2026-12-26 · S1/session-43 · ADR-017 Accepted (not merged): OpenTelemetry traces and metrics in
  the API and the worker, exported over OTLP only when `OTEL_EXPORTER_OTLP_ENDPOINT` is set (off by
  default and in every deployment); span and metric attributes reduced to an allowlist, SQL without
  literals or bind values, trace ids on log lines. The telemetry backend still requires approval.
- 2026-12-26 · S1/session-40 · ADR-019 amended (not merged): the assessment demo is deployed on
  one host behind an existing Traefik, as a Compose stack: TLS-only PostgreSQL verified by name,
  non-superuser migrations, secrets generated on the host, HSTS at the edge. The production hosting
  target stays open.
- 2026-12-26 · S1/session-39 · ADR-040 amended: CI scans all five container images with Trivy and fails
  on a fixable HIGH or CRITICAL advisory; the base image pin moves to Node 24.24.0 and the runtime images
  drop the bundled npm, corepack and yarn. The SBOM of a pull request records the pushed commit.
- 2026-12-26 · S1/session-44 · ADR-042 Accepted (not merged): `POST /v1/audit/export` gives a
  Prudent administrator the tenant's whole audit trail and seals as JSON Lines, recorded in the trail
  as `audit.exported`; `pnpm audit:verify-export` checks it offline (no database, no network) with
  the same chain and seal functions as `GET /v1/audit/verify`, trusting only public keys the auditor
  passes. ADR-039 amended by it.
- 2026-12-26 · S1/session-37 · ADR-040 Accepted (not merged): `pnpm deps:audit` fails CI on any high
  or critical advisory (weekly too), exceptions only by GHSA id with a reason and an expiry; a
  checked CycloneDX SBOM per app is archived for every run. The first scan's two high advisories
  (`effect`, `mysql2`, via the Prisma CLI) are fixed by version floors (ARK-42). Session 36 merged
  in PR #88.
- 2026-12-26 · S1/session-36 · ADR-039 Accepted (not merged): the worker seals each tenant's audit
  chain head with an Ed25519 key the database never holds, and verification checks the seals, so a
  rewrite by the table owner that recomputes the chain is caught (ARK-40). ADR-010 amended by it.
  Session 35 merged in PR #87; its limits were raised in review to 32 KiB and 1 MiB, not the 16 KiB
  and 512 KiB the entry below records.
- 2026-12-26 · S1/session-35 · ADR-038 Accepted (not merged): request bodies are read per route,
  16 KiB by default and 512 KiB for a report, each limit checked against the largest body its
  contract accepts; four unbounded request fields bounded (ARK-39). Session 34 merged in PR #86.
- 2026-12-26 · S1/session-34 · ADR-009 Accepted (merged in PR #86): the `Idempotency-Key` header on the
  five money writes, claimed in the request's own tenant transaction so the key and the effect
  commit together (ARK-36). The ADR, a seven-line stub until now, is written out in full. Session
  33 merged in PR #85.
- 2026-12-26 · S1/session-33 · ADR-018 §5 extended (not merged): every portal list pages on screen,
  25 at a time, over the complete list the API's cursor returns; and the portals' acceptance
  criteria (ARK-27, ARK-28, ARK-29) are proven end to end. Session 32 merged in PR #84.
- 2026-12-26 · S1/session-32 · ADR-018 §4 extended (not merged): `pnpm demo:credentials` gives each
  demo account in a deployed tenant its own password and ends its sessions, and `pnpm demo:check`
  proves each signs in only on its own portal and that the investors' books are disjoint
  (ARK-32). Session 31 merged in PR #83.
- 2026-12-26 · S1/session-31 · ADR-010 Accepted by the owner. It was built in S1/session-1 and
  written to since S1/session-5, but its status had stayed Proposed.
- 2026-12-26 · S1/session-31 · ADR-018 §5 extended; ADR-010 and ADR-028 on screen (not merged): a
  Market page in the admin and investor portals (exposure at today's prices, not-valued
  transactions with the reason, every price series and its observations) and an administrator's
  Audit trail page (entries by sequence number, filterable by type, and the chain verified on
  the first page or when asked, since each verification re-hashes the whole trail).
- 2026-12-26 · S1/session-30 · ADR-018 §3 corrected and §5 extended; ADR-031 and ADR-032 on screen
  (not merged): organisations recorded, edited with a reason, checked against the register,
  suspended, reactivated and archived; people invited to any organisation, their role changed and
  their membership suspended, reactivated or ended; and a Team page for Prudent's people and every
  invitation. ADR-018's "Team and invitations" line had described the page before it existed.
  Session 29 merged in PR #81.
- 2026-12-26 · S1/session-29 · ADR-018 §5 extended; ADR-031, ADR-033 and ADR-034 on screen (not
  merged): transactions complete in the admin portal — open, change terms (correction or amendment,
  only the changed terms sent), close (administrator), reverse a repayment (administrator) — and a
  History tab in every portal with the changes old and new and the access grants. Money inputs are
  now grouped in thousands. Session 28 merged in PR #80.
- 2026-12-26 · S1/session-28 · ADR-018 §5 extended, ADR-030 amended (not merged): milestones complete
  in the portals (set, revise, confirm an activity, cancel; detail pages in every portal), and a
  milestone met by its verified data cannot be cancelled (`milestone_met`); it stays revisable.
  The API overview's "Workflows served" table corrected: it still said "screen no" for steps the
  portals have had since session 22. Session 27 merged in PR #79.
- 2026-12-26 · S1/session-27 · ADR-018 §5 extended, ADR-027's actions all on screen (not merged):
  manual alerts raised from the admin portal, the alert rules run on demand by an administrator,
  recommendations recorded against an alert, withdrawn with a reason, and answered once by the
  investee; a Recommendations list in every portal, and the investee's Alerts page. No API change.
  Session 26 merged in PR #78.
- 2026-12-26 · S1/session-26 · ADR-018 §5 extended, ADR-026's portal screens built (not merged): reports
  complete in the portals — a draft's content edited, findings added and removed, evidence uploaded
  and downloaded through the portal as the signed-in person, a published report corrected by a new
  revision. ADR-026 extended: `PATCH /v1/reports/:id` takes an optional `expectedUpdatedAt` and refuses
  a stale edit `report_changed`. Session 25 merged in PR #77.
- 2026-12-26 · S1/session-25 · ADR-018 §4 (the sample book) retired (not merged): the pages run on the
  API only; `pnpm db:story` writes the seeded people's monitoring history through the API.
- 2026-12-26 · S1/session-24.1 · ADR-018 status corrected: §5 (pages on the API) merged to develop in
  PR #68, not deployed.
- 2026-12-26 · S1/session-24 · ADR-018 §5 built (not merged): the portals' pages read and act through the
  API (`PORTAL_DATA=api`), view models aligned to the contracts, sample book versioned; end-to-end
  through two portals. Evidence, amendments, milestones and other admin screens deferred (§5).
- 2026-12-26 · S1/session-22.1 · ADR-018 status corrected: portal side merged to develop in PR #64,
  not deployed. Page data in `api` mode remains open (session 24).
- 2026-12-26 · S1/session-23 · ADR-026 extended (merged in PR #65): `MonitoringReport.contributors`, the
  people maker-checker is enforced on, in the order they first contributed; Prudent-only like `returns`.
  Lets the portals hide "Publish" from a contributor instead of relying on `maker_checker_required`.
- 2026-12-26 · S1/session-22 · ADR-018 portal side built (not merged): the three portals on a shared
  portal-kit, sign-in and the sealed session per §1–§3, and a new §4 sample-book mode (no password,
  development and test only, never mixed with API sessions) that serves the screens until the API data
  source is wired. Page data in `api` mode is the open item.
- 2026-12-26 · S1/session-21.1 · ADR-036 and ADR-037 status corrected: merged to develop in PR #18,
  not deployed.
- 2026-12-25 · S1/session-21 · ADR-036 Accepted and built (not merged): role `prudent_auth` alone
  touches the authentication tables; five tenant-bound definer functions for the API; sessions and
  reset links only for active people; lifecycle changes end sessions; reset limits per caller and
  per account; organization and audit policies fail closed; expired buckets swept. Amends ADR-007,
  ADR-013 and ADR-023.
- 2026-12-25 · S1/session-21 · ADR-037 Accepted, provider-independent parts built (not merged):
  deployed transport refused at boot and verified on the wire, secrets inventory and rotation,
  migrations proven without superuser, HSTS policy and edge check. Provider acceptance awaits
  ADR-019. Amends ADR-007, ADR-016 and ADR-019.
- 2026-12-25 · S1/session-20 · ADR-035 status corrected: merged to develop in PR #16, not deployed.
- 2026-12-25 · S1/session-19 · ADR-035 Accepted and built (merged in PR #16): a feature-level
  typed client (`createPrudentApi`) proven end to end; `monitoring.ts` contracts split by area with no
  export renamed; keyset paging in SQL for transactions, alerts, recommendations, reports and activity
  (opaque cursors; milestones stay in memory because their status is derived when read); dashboards
  composed from existing endpoints (ADR-032 gap 3 closed by decision); sweep lease strategy written
  for a second instance (gap 5); migration `20270106090000_same_tenant_references` refuses any
  reference to another tenant's row, with a catalog test for foreign keys added later.
- 2026-12-25 · S1/session-19 · ADR-034 status corrected: merged to develop in PR #15, not deployed.
- 2026-12-25 · S1/session-18 · ADR-034 Accepted and built (merged in PR #15): `POST
/v1/transactions/:id/repayments/:repaymentId/reversal` (admin, reference + reason) records a
  compensating ledger entry for the whole repayment; once only, never a reversal, same transaction,
  never dated before the repayment, never under a closed transaction. Milestone progress leaves out
  reversed pairs. ADR-033 amended: only activity milestones count as open work at closure.
- 2026-12-25 · S1/session-17.1 · ADR-033 merged to develop (PR #13) and hardened: alerts on a closed
  transaction change only by a true acknowledgement or resolution (migration
  `20270104090000_closed_alert_update_allowlist`); report and evidence history proven end to end.
- 2026-12-25 · S1/session-17 · ADR-033 Accepted and built: `POST /v1/transactions/:id/close` (admin,
  reason, refused while principal or work is outstanding), the grant ended in the same transaction
  with `end_kind`, closed transactions final by trigger, and read-only history for the investor whose
  grant the closure ended. Amends ADR-023; resolves ADR-032 gap 1. Not merged yet.
- 2026-12-25 · S1/session-16 · ADR-032 merged to develop (PR #11). Remaining backend gaps recorded in
  it: closing a transaction and ending investor access (next), alert delivery and a dashboard summary
  (with the portals), re-joining an ended member, one scheduler per instance.
- 2026-12-25 · S1/session-16 · ADR-032 Accepted and built: membership lifecycle (suspend, reactivate, end,
  change role; last administrator protected under a lock), activity history and an audit view with reads
  narrowed by RLS, book-wide report and recommendation queues, alerts from four sources (adverse price and
  overdue milestone on a schedule in the API process, and manual), and evidence in a private S3-compatible
  bucket (Cloudflare R2). Amends ADR-010, ADR-023, ADR-026 and ADR-027. Notifications and the dashboard
  summary deferred to the portal work.
- 2026-12-25 · S1/session-15 · ADR-031 merged to `develop` in PR #10. Not deployed.
- 2026-12-25 · S1/session-15 · ADR-031 Accepted and built: organization profiles keyed by CAC registration
  (look-alike names held for confirmation, verification as an outcome, suspend and archive, members edit
  their own contact), and transaction terms changed only by a recorded correction or amendment, enforced
  by a deferred trigger for any writer. ADR-030 amended (a term can no longer move under an open
  milestone). Transfer, four-eyes and effective-dated terms deferred by design.
- 2026-12-25 · S1/session-15 · ADR-030 merged to `develop` in PR #9, with the review hardening (cross-tenant
  guard, term checked only on change, cited report locked, RESTRICT on the confirming users). Not deployed.
- 2026-12-25 · S1/session-14 · ADR-030 Accepted and built: milestones of three kinds (procurement volume,
  cumulative repayment, confirmed activity), status computed on read from published reports and the
  repayment ledger only; set, revised with a reason, confirmed and cancelled by Prudent operators, read by
  both parties; guarded by CHECKs, a trigger and RLS. Overdue-milestone alerts deferred.
- 2026-12-25 · S1/session-14 · ADR-029 merged to `develop` in PR #8, with the review fixes (evidence
  timestamp before the storage write, no persistence re-exports, root-layout rule widened). Not deployed.
- 2026-12-25 · S1/session-13 · ADR-029 Accepted and built: every feature-module operation is a
  use-case handler (23 commands, 23 queries) under `application/use-cases`, called directly by controllers in
  `presentation/http`; read models under `infrastructure/persistence`; three new boundary rules.
  ADR-025 amended (§5 services → handlers, §10 rules). No behaviour change.
- 2026-12-25 · S1/session-13 · ADR-028 merged to `develop` in PR #7, with the review fixes (bounded
  worker shutdown, stale fallback FX rates, history backfill, single rounding to kobo, case-insensitive
  exposure grouping). Not deployed.
- 2026-12-25 · S1/session-12 · ADR-028 Accepted and built: IMF PCPS soybeans and lithium, CBN and
  open.er-api FX, simulated sesame labelled as such; origin required (market or simulated, plus
  derived for index-basis deals), append-only observations with revisions, recorded snapshots for a
  fresh deployment, never a simulated fallback; per-transaction price, margins, mark-to-market on
  verified volume, cover, headroom and −10/−20/−30% sensitivity; exposure by commodity. The
  adverse-price alert is deferred.
- 2026-12-25 · S1/session-12 · ADR-027 merged to `develop` in PR #6, with the review fixes (cleared
  alerts stay cleared on a further compliant report; the latest period, not the latest publication,
  drives alerts and verified metrics; high needs 10 points beyond the threshold). Not deployed.
- 2026-12-25 · S1/session-11 · ADR-027 Accepted and built: procurement-shortfall alerts raised in
  the publishing transaction (exact integer rule, strict "exceeds", high at twice the threshold or 10 points beyond it), one
  unresolved alert per transaction with an observation per published report, cleared automatically
  but resolved only by a person with a reason, a new alert after resolution; recommendations with a
  responsible party and due date, one investee response, closed only by Prudent; verified metrics on
  transactions from published reports only. Not merged or deployed.
- 2026-12-25 · S1/session-11 · ADR-026 merged to `develop` in PR #5, with the review fixes
  (UTF-8 file names, database four-eyes for submitters and uploaders, supersession guard, evidence
  repair). Not deployed.
- 2026-12-28 · S1/session-10 · ADR-026 Accepted and built: monitoring reports as an aggregate
  (draft, submitted, returned with remarks, published with an `issuesFound` attestation, superseded by
  an amendment that names it and says why); four eyes by person in the aggregate and a database
  `CHECK`; evidence recognised by its bytes, stored by SHA-256 on the server disk and re-hashed on
  read; investors and investees see published reports only. Not merged or deployed.
- 2026-12-27 · S1/session-9 · ADR-023 Accepted by the owner as built (sessions 5 and 7). ADR-025
  merged to `develop` in PR #3. Neither is deployed.
- 2026-12-27 · S1/session-8 · ADR-025 Accepted and built: shared kernel (`ValueObject`, `Id`,
  `Entity`, `AggregateRoot`, `DomainEvent`); `Money`; typed UUIDv7 ids; `Transaction` and `Invitation`
  aggregates whose domain events are the audit entries; repository interfaces with tokens, Prisma
  implementations in `infrastructure/`; enforced by `domain-is-pure` and
  `domain-types-only-from-database`. Reads stay as queries.
- 2026-12-27 · S1/session-8 · ADR-013 and ADR-024: session 6 is merged into `develop`; not deployed.
- 2026-12-27 · S1/session-7 · ADR-023 amended: an organization's `kind` (`PRUDENT`, `INVESTOR`,
  `INVESTEE`) is now `type` with lowercase values, in the database, the API and the error code
  `role_mismatch_type` (was `role_mismatch_kind`). Status unchanged.
- 2026-12-24 · S1/session-6 · ADR-013, ADR-024 built; ADR-018 built on the API side (portal screens
  not built). Better Auth is called by our own controllers and its HTTP handler is not mounted, so its
  limiter is off and ours (Postgres fixed window, per IP and per account) does the job. Invitation
  acceptance became one database transaction. Every response uses the envelope. ADR-023's
  `role_mismatch` retired in code. Not merged or deployed.
- 2026-12-24 · S1/session-6 · ADR-024 Accepted: Paystack-style envelope on every response
  (`{ status, message, data }`; errors `{ status: false, message, code, fields?, meta?, requestId }`),
  replacing the unrecorded RFC 9457 format; lists paged in `meta`; replays flagged by header; money as
  bigint kobo sent as digit strings without a unit suffix. Not built yet.
- 2026-12-24 · S1/session-6 · ADR-013 and ADR-018 Accepted after research: Better Auth inside the
  API replaces the Auth0 draft (own-design screens required; identity data kept in our Postgres).
  Opaque server-side sessions, not JWTs; invite-only onboarding with our own invitations; Argon2id;
  30 min idle and 8 h absolute; the development token issuer to be retired. Amends ADR-023
  (`role_mismatch` retired). Nothing built yet.
- 2026-12-24 · S1/session-6 · ADR-013 and ADR-018 decisions written for approval: Auth0 as the
  identity provider; the token carries only the user and the workspace (roles come from the
  membership); each portal's server holds an encrypted session cookie and calls the API, so no token
  reaches the browser. Nothing built yet.
- 2026-12-24 · S1/session-5 · ADR-023 recorded and built (organizations, memberships, access grants,
  record-level RLS); awaiting owner acceptance. It amends ADR-007 and ADR-013. ADR-010: tables renamed
  to `audit_*`, first writers added. ADR-009: the first writes are idempotent by business reference;
  the interceptor is still not built.
- 2026-12-24 · S1/session-4 · Scope cleanup. ADR-020 Accepted: the product is Prudent Monitoring as
  defined by the Ark assessment. ADR-012 Withdrawn; its rule-engine code removed. ADR-010 reframed as
  the audit trail; ADR-011 reframed for report and alert state transitions; ADR-013 drops the
  acting-agent claim.
- 2026-12-24 · S1/session-3 · Owner accepted ADR-004, 005 (including the Prisma 7 pin), 006, 007, 008,
  015, 016 and 021; each was already built and is unchanged.
- 2026-12-24 · S1/session-2 · ADR-022 Accepted. ADR-001…021 moved out of
  `docs/architecture/architecture-decisions.md` into one file each; statuses restated in the
  register's vocabulary.
- 2026-12-24 · S1/session-1 · ADR-001…021 recorded with the repository foundation. ADR-013 gains an
  interim development-only token issuer.
