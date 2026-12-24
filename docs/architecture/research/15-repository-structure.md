# 15. Proposed repository structure: `prudent-platform`

**Status:** Proposed. Nothing is scaffolded. Packages are created only in the phase that needs them; this document lists each package's phase.

## 15.1 Tree

```
prudent-platform/
├─ apps/
│  ├─ api/                 NestJS HTTP app: edge, decision, execution, approval, admin, evidence controllers   [P0]
│  ├─ worker/              Nest standalone app context: outbox relay, timers, sealer, webhooks, reconciler     [P0]
│  └─ console/             Approver and policy console (Next.js)                                                [P3]
├─ packages/
│  ├─ kernel/              Branded ids, Result, domain errors, clock, canonical JSON (JCS), action digest        [P0]
│  ├─ platform/            db (Kysely, RLS tx runner, roles), outbox/inbox, jobs, config, observability, crypto  [P0]
│  ├─ contracts/           OpenAPI 3.1 sources, generated types, event schemas, problem codes                     [P0]
│  ├─ tenancy/             Tenants, environments, suspension, tenant scope                                       [P1]
│  ├─ identity/            Credential verification, issuers, applications, agents, principals, delegations       [P1]
│  ├─ catalog/             Action and resource types, attribute schemas, risk and data classes                    [P2]
│  ├─ policy/              Policy sets and versions, validation, PolicyEngine port, Cedar adapter, tier combiner [P2]
│  ├─ limits/              Counters, windows, reservations                                                       [P2]
│  ├─ decisions/           Decision orchestration, records, tokens, obligations, simulation                      [P2]
│  ├─ approvals/           Approval requests, votes, approver rules, SoD, timers                                  [P3]
│  ├─ enforcement/         Execution reports, token redemption, enforcement points, reconciliation               [P3]
│  ├─ evidence/            Chain append (P1), checkpoints, sealing, bundles, retention                            [P1→P4]
│  ├─ integrations/        Webhooks, notification channels, CIBA client, IdP connectors, broker adapters         [P3→P5]
│  └─ testing/             Test containers, fixtures, fitness-test helpers, adapter conformance suite            [P0]
├─ sdks/
│  ├─ typescript/          @prudent/pep: decide, verify token, guard(), Nest/Express/Fastify middleware          [P3]
│  └─ python/              prudent-pep                                                                           [P5]
├─ adapters/
│  ├─ envoy-ext-authz/     gRPC ext_authz bridge (Go or TS)                                                       [P5]
│  └─ commerce-broker-*/   First E3 broker adapter for the pilot                                                  [P5]
├─ tools/
│  ├─ verifier/            Open-source offline evidence verifier (library + CLI, separate licence)               [P4]
│  ├─ policy-analysis/     Rust job wrapping cedar-policy-symcc for widening checks                              [P2b]
│  └─ gates/               run-gates.mjs + check-*.mjs                                                           [P0]
├─ db/
│  ├─ migrations/          Plain SQL, forward-only, applied by the migrator role                                 [P0]
│  └─ migration-fixtures/  <name>.sql / .assert.sql / .refuse.sql per constraint-adding migration                [P0]
├─ infra/
│  ├─ docker/              Dockerfile (digest-pinned base, non-root), compose for local dev                      [P0]
│  └─ deploy/              Helm chart or Terraform for the pilot environment                                     [P0→P5]
├─ docs/                   This blueprint, ADRs (docs/adr), runbooks, threat model                               [now]
└─ .github/workflows/      ci.yml (no branch filter on pull_request), migration-data.yml                         [P0]
```

**Not included, on purpose:**
- `agents/`, `orchestration/` or `registry-ui/`: agent management is out of scope (ADR-003).
- `mcp-gateway/` until a prototype proves the multi-round-trip mapping (later phase).
- No per-industry packages: industry specifics are catalogue data, policies and adapters.

## 15.2 Component specifications

| Component | Responsibility | Owner* | Depends on | Public interface | Testing expectation | Phase |
|---|---|---|---|---|---|---|
| `kernel` | Shared primitives with no I/O | Platform team | — | `TenantId`, `Brand`, `Result`, `DomainError`, `canonicalize()`, `actionDigest()` | Unit plus golden vectors for canonicalisation and digest (shared with SDKs) | P0 |
| `platform` | Database access, RLS transaction runner, outbox/inbox, jobs, config, OpenTelemetry, KMS signer | Platform | kernel | `withTenantTx(scope, fn)`, `Outbox.add(tx, evt)`, `Inbox.once(tx, consumer, id)`, `Signer.sign(purpose, tenant?, bytes)` | Integration tests against real Postgres. Leak tests: settings do not survive the transaction | P0 |
| `contracts` | API and event contracts | Platform plus API owner | — | OpenAPI documents, generated TS types | Diff gate: generated output is current | P0 |
| `tenancy` | Tenant lifecycle, suspension | Identity team | kernel, platform | `TenantScope` brand, `assertActive()` | Suspension coverage across every entry point | P1 |
| `identity` | Credential verification, actor context, delegations, minimal agent registry | Identity | tenancy | `verify(credential, req) → ActorContext`, `Delegations.create/revoke/suspend`, `Agents.suspend` | Unit (JWT, DPoP, mTLS vectors); end-to-end revocation scenario S-05 | P1 |
| `catalog` | Governed action vocabulary | Policy team | tenancy | `ActionTypes.get/validate(request)` | Schema validation fixtures | P2 |
| `policy` | Authoring, versions, engine, combiner | Policy | catalog | `PolicyEngine.evaluate(tier, request, slice)`, `Versions.activate()`, `simulate()` | Policy fixture tests; combiner lattice exhaustive tests; error-means-deny tests | P2 |
| `limits` | Counters and reservations | Decision team | tenancy | `reserve/commit/release` | Concurrency scenario (parallel reserves) against real Postgres | P2 |
| `decisions` | Orchestrates a decision; issues tokens | Decision | identity, catalog, policy, limits, evidence | `decide(actor, request, opts)` | Scenario tests S-01 to S-04; latency benchmark | P2 |
| `approvals` | Human oversight | Oversight team | decisions, identity, evidence | `request/vote/cancel/expire` | Scenario tests: double vote, two tabs, expiry race, revoke mid-flight | P3 |
| `enforcement` | Token redemption, reports, reconciliation | Decision | decisions, limits, evidence | `redeem(token)`, `report(...)` | Single-use, idempotency, unreported sweep | P3 |
| `evidence` | Chain, checkpoints, sealing, bundles | Evidence team | kernel, platform, tenancy | `append(tx, event)`, `seal()`, `bundle(query)` | Property tests for chain/Merkle; tamper-injection tests; verifier round-trip | P1 (append) / P4 |
| `integrations` | Outbound delivery and channels | Integrations | approvals, evidence | `Webhooks.deliver`, `Channels.notify` | SSRF tests, signature vectors, retry ladder | P3–P5 |
| `testing` | Shared test infrastructure | Platform | all, as dev dependency | containers, factories, `scanSources()` with a minimum-corpus assertion | — | P0 |
| `sdks/typescript` | PEP SDK | SDK owner | contracts (generated), kernel digest vectors | `decide`, `guard`, `verifyDecisionToken`, `report` | Adapter conformance suite, fail-closed tests | P3 |
| `tools/verifier` | Independent verification | Evidence | kernel (copied, not imported, to keep it standalone) | `prudent-verify bundle.zip` | Round-trip with tampered bundles | P4 |

\*"Owner" names a role. With a small team, one person may hold several roles; the point is that each package has exactly one owner.

## 15.3 Dependency map and boundary rules

```mermaid
flowchart BT
  kernel --> platform
  kernel --> contracts
  platform --> tenancy
  tenancy --> identity
  tenancy --> catalog
  tenancy --> limits
  tenancy --> evidence
  catalog --> policy
  identity --> decisions
  policy --> decisions
  limits --> decisions
  evidence --> decisions
  decisions --> approvals
  decisions --> enforcement
  approvals --> integrations
  enforcement --> integrations
  decisions --> api[apps/api]
  approvals --> api
  enforcement --> api
  integrations --> worker[apps/worker]
  evidence --> worker
```

Arrows point from dependency to dependent: `kernel → platform` means platform depends on kernel.

**Rules, enforced from the first commit:**
1. **`dependency-cruiser`** configuration encodes the graph above. CI fails on any edge that is not listed, any cycle, any deep import (`packages/*/src/**` from outside the package), and any `apps/*` import from a package.

   Boundaries must be enforced by a tool that runs in CI, not only described in documentation. A documented control that does not exist is worse than none [R].
2. Packages expose one `index.ts`. Each package's `package.json` `exports` names only that file.
3. Packages build to `dist` with TypeScript project references, so apps run compiled output without runtime path-mapping. No runtime path-mapping workaround is needed [R].
4. `evidence.append` takes a transaction handle, so evidence cannot be written outside a transaction.
5. A fitness test fails any SQL issued outside `withTenantTx`, except migrations and the sealer role.

## 15.4 Configuration conventions

- One schema-validated config per app (zod or Joi), validated at boot. Combinations that are unsafe in a given environment are refused at boot rather than documented: a rule enforced only by a document is not enforced [R].
- `APP_ENV ∈ {development, test, staging, production}` is **required with no default**. Developer-only behaviour is gated by an allowlist (`development | test`), never by `!== 'production'`. Otherwise a shared sandbox is treated as a laptop [R].
- Tenant data mode (`sandbox`/`production`) comes from the credential, not from `APP_ENV`.
- Secrets are never read from `.env` files in deployed environments; they come from KMS or a secret manager. `.env.example` lists names only.
- Every outbound host has a configured deadline. A fitness test checks that deadlines are installed before any client is created.

## 15.5 Development tooling

| Area | Tool | Notes |
|---|---|---|
| Package manager | pnpm workspaces | Native-build allowlist (`allowBuilds`) |
| Language | TypeScript strict; `noUncheckedIndexedAccess` | `no-explicit-any: error` from day one, with no grandfathered list |
| Lint and boundaries | ESLint + dependency-cruiser | — |
| Tests | Vitest (unit), Vitest + Testcontainers (integration and e2e against real Postgres and Redis), Playwright (console, P3) | Every suite is reachable from `pnpm test:all` and from CI. Suites outside the standard commands rot unnoticed [R] |
| Policy | Cedar CLI for validation; `cedar-policy-symcc` in `tools/policy-analysis` | — |
| API | OpenAPI 3.1 (authored in TypeSpec or YAML) → SDK and DTO generation | — |
| Gates | `tools/gates/run-gates.mjs` auto-discovers `check-*.mjs`, prints skips with reasons, and supports `--strict`; `check-gates-wired` ensures every gate runs in CI | A gate that is not wired into CI is not a gate [R] |
| Containers | Digest-pinned Node 24 base image, non-root user, one image with an `APP` switch | — |
| CI | GitHub Actions; `pull_request` trigger has no branch filter | A `branches` filter on `pull_request` makes stacked PRs run zero checks [R] |
