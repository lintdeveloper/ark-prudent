# 2. System context and component architecture

**Status:** Proposed.

## 2.1 System context (C4 level 1)

```mermaid
flowchart TB
  subgraph Actors
    U((End user /<br/>principal))
    AGT[AI agent or AI-powered app]
    ADM((Tenant admin /<br/>policy author))
    APR((Approver))
    AUD((Auditor / regulator))
  end
  P[Prudent platform]
  IDP[Identity providers<br/>Okta, Entra, Auth0, Keycloak,<br/>SPIFFE, tenant OIDC]
  RS[Resource-owner systems<br/>payments, EHR, commerce, SaaS admin]
  GW[Gateways<br/>Envoy, agentgateway, Kong, MCP gateways]
  NOTIF[Notification channels<br/>email, Slack/Teams, CIBA push]
  TSA[RFC 3161 time-stamp authority]
  WORM[(Object storage with compliance-mode lock)]
  SIEM[Customer SIEM / GRC tools]

  U -->|delegates authority| AGT
  AGT -->|actions via| GW
  AGT -->|actions via| RS
  GW -->|decision requests| P
  RS -->|decision requests, execution reports| P
  P -->|validates tokens, JWKS, introspection| IDP
  ADM -->|policies, catalogue, approver rules| P
  P -->|approval tasks| NOTIF
  APR -->|approve / reject with step-up| P
  P -->|checkpoint timestamps| TSA
  P -->|sealed evidence segments| WORM
  P -->|event stream, evidence exports| SIEM
  AUD -->|verifies bundles offline| P
```

**Trust boundaries [R]:**
- **TB1 — the agent is untrusted input.** Its prompts, its narrative and any tool annotations it presents carry no authority. The MCP specification says tool annotations must be treated as untrusted unless they come from trusted servers [V].
- **TB2 — the enforcement point.** It is trusted to the extent of its enforcement level (see [07](07-enforcement.md)). Its reports are authenticated but are claims, not facts.
- **TB3 — identity providers.** They are trusted per tenant configuration: the issuers registered per tenant.
- **TB4 — inside Prudent.** Tenant boundaries are enforced by the database (row-level security), not only by application code.
- **TB5 — evidence anchoring.** The time-stamp authority and the WORM store sit outside Prudent's write authority, so Prudent itself cannot silently rewrite history.

## 2.2 Containers (C4 level 2)

```mermaid
flowchart LR
  subgraph api["apps/api (NestJS, ≥ 2 replicas)"]
    EDGE[Edge: authn, tenant resolution,<br/>rate limits, request context]
    DAPI[Decision API<br/>AuthZEN + /v1/decisions]
    XAPI[Execution report API]
    AAPI[Approvals API]
    MAPI[Admin API: catalogue, policies,<br/>delegations, agents, approver rules]
    EAPI[Evidence API: query, export, checkpoints]
  end
  subgraph worker["apps/worker (Nest standalone context)"]
    OUT[Outbox relay<br/>SKIP LOCKED + lease]
    TIM[Approval timers:<br/>expiry, escalation sweeper]
    SEAL[Evidence sealer:<br/>Merkle checkpoint, sign, TSA, WORM]
    HOOK[Webhook delivery<br/>Standard Webhooks]
    REC[Reconciler: decisions without<br/>execution reports]
    RET[Retention and partition jobs]
  end
  console["apps/console (Phase 3)<br/>approver and policy console"]
  verifier["tools/verifier (Phase 4)<br/>open-source offline verifier"]
  sdk["sdks/typescript (Phase 3)<br/>PEP SDK"]
  PG[(PostgreSQL)]
  RD[(Redis)]
  KMS[[KMS]]
  OBJ[(Object storage)]
  api --- PG
  api --- RD
  api --- KMS
  worker --- PG
  worker --- RD
  worker --- KMS
  worker --- OBJ
  console --> api
  sdk --> api
  verifier -.reads bundles.-> OBJ
```

| Container | Responsibility | Why a separate deployable |
|---|---|---|
| `api` | Synchronous paths: decisions, execution reports, approvals, admin, evidence reads | Latency-sensitive and horizontally scaled. The decision path has an SLO ([18](18-quality-and-acceptance.md)) |
| `worker` | Asynchronous and scheduled work | Isolates slow and outbound I/O from the decision path. The worker boots the same dependency-injection container as the API, not a hand-built composition root |
| `console` | Web UI for approvers and policy authors | Phase 3. A separate app because it is a browser surface with different security headers and session model |
| `verifier` | CLI and library that verify evidence bundles without Prudent | Phase 4. Released as open source so auditors need not trust Prudent |
| `sdk` | PEP library for resource-owner services | Phase 3. Published to npm; Python follows in Phase 5 |

**Infrastructure dependencies:**

| Dependency | Use | Status |
|---|---|---|
| PostgreSQL 16 or later | System of record | Required |
| Redis | DPoP `jti` replay cache, cache invalidation (pub/sub), rate limits, BullMQ wake-ups | Required. Losing Redis degrades only, never corrupts, because Postgres stays authoritative |
| KMS | Decision-token, checkpoint and evidence-bundle signing keys | Required |
| Object storage with compliance-mode object lock | Sealed evidence segments | Required from Phase 4 |
| RFC 3161 time-stamp authority | Checkpoint timestamps | Required from Phase 4 |
| OpenTelemetry collector | Traces and metrics | Required |

## 2.3 Components inside the monolith (C4 level 3)

```mermaid
flowchart TB
  subgraph platform["platform (technical, no business rules)"]
    DB[db: Kysely, RLS tx runner,<br/>roles, migrations]
    OBX[outbox + inbox]
    JOBS[jobs: BullMQ wake-ups, sweeper base]
    OBS[observability: OTel, logging, redaction]
    CFG[config: schema-validated, no defaults for env]
    CRY[crypto: KMS signer, envelope encryption, JWKS]
  end
  kernel[kernel: branded ids, errors, canonical JSON,<br/>action digest, clock, Result]
  tenancy[tenancy: tenants, environments, suspension]
  identity[identity: credential verification, actor context,<br/>applications, agents, principals, delegations]
  catalog[catalog: action types, resource types,<br/>attribute schemas, risk and data classes]
  policy[policy: policy sets, versions, validation,<br/>PolicyEngine port, Cedar adapter, tier combiner, simulation]
  limits[limits: counters, reservations, windows]
  decisions[decisions: decision orchestration, decision records,<br/>decision tokens, obligations]
  approvals[approvals: requests, votes, approver rules,<br/>SoD, expiry, escalation]
  enforcement[enforcement: execution reports, token redemption,<br/>reconciliation, enforcement levels]
  evidence[evidence: event chain, checkpoints, sealing,<br/>bundles, retention, export]
  integrations[integrations: webhooks, notification channels,<br/>CIBA client, IdP connectors]

  decisions --> identity
  decisions --> catalog
  decisions --> policy
  decisions --> limits
  decisions --> evidence
  approvals --> decisions
  approvals --> identity
  approvals --> evidence
  enforcement --> decisions
  enforcement --> limits
  enforcement --> evidence
  integrations --> approvals
  policy --> catalog
  identity --> tenancy
  catalog --> tenancy
  evidence --> tenancy
  tenancy --> kernel
  identity --> kernel
  policy --> kernel
  evidence --> kernel
  decisions --> platform
  evidence --> platform
```

**Dependency rules [R]** (enforced by dependency-cruiser from the first commit; see [15](15-repository-structure.md)):
1. `kernel` depends on nothing in the repo. `platform` depends only on `kernel`.
2. Domain packages may depend on `kernel`, `platform`, `tenancy` and on packages *below* them in the graph above. The graph must stay acyclic.
3. A package is imported only through its public entry point (`index.ts`). Deep imports fail the build.
4. Apps compose packages. No package imports an app.
5. **Evidence is written by its owning module, inside that module's transaction,** through the `evidence` package's `append(tx, event)` API. No module writes evidence after commit.

## 2.4 The decision path at a glance

```mermaid
sequenceDiagram
  autonumber
  participant PEP as PEP (SDK guard / gateway)
  participant API as api: Edge
  participant ID as identity
  participant CAT as catalog
  participant POL as policy (Cedar)
  participant LIM as limits
  participant DEC as decisions
  participant EV as evidence
  PEP->>API: POST /v1/decisions (credential, action, resource, context, idempotency key)
  API->>ID: verify credential (sig, iss, aud, exp, DPoP/mTLS), resolve tenant from issuer
  ID-->>API: ActorContext (tenant, app, agent, principal, delegation@epoch)
  API->>DEC: decide(actorContext, actionRequest)
  DEC->>CAT: validate action against catalogue schema, classify risk and data
  DEC->>POL: evaluate tiers 0–3 over the entity slice
  POL-->>DEC: per-tier results, determining policies, errors
  DEC->>LIM: reserve counters (only if outcome permits)
  DEC->>EV: append decision.rendered (same tx)
  DEC-->>API: Decision {id, outcome, obligations, token?, policySetHash}
  API-->>PEP: 200 decision (+ signed single-use decision token on permit/restrict)
  Note over PEP: executes only if outcome ∈ {permit, restrict} and token verifies
  PEP->>API: POST /v1/executions (token, outcome digest, status)
  API->>EV: append execution.reported (same tx as reservation commit)
```

The decision path is **fail-closed by default**. Every error, timeout, malformed policy or missing delegation produces `deny` with a distinct reason code (ADR-006). A per-action-class `failure_mode` may be set to `open` only for actions catalogued at `low` risk. When it is used, the PEP records it as a separate evidence event (`decision.unavailable_fail_open`), so the gap is visible and never silent.
