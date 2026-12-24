# 1. Product and architecture overview

**Status:** Proposed blueprint, not approved. Written 24 December 2026. Nothing has been implemented.
**Evidence markers used throughout these documents:**
- **[V]** verified from a primary source or by reading code;
- **[S]** secondary source;
- **[R]** recommendation (an architectural conclusion, not a finding);
- **[A]** assumption that still needs testing.

Research notes with the sources behind every finding are in `docs/research/notes/`.

## 1.1 What Prudent is

Prudent is **governance, policy decision and enforcement infrastructure** for actions that AI-powered systems take against applications, APIs, data and business operations. It answers five questions for every governed action:

| # | Question | Prudent capability | Primary document |
|---|---|---|---|
| 1 | Who or what is requesting the action? | Identity and authority (actor context, delegation) | [04](04-identity-and-delegation.md) |
| 2 | Is it permitted under the applicable policies? | Policy decision | [06](06-policy-decision.md) |
| 3 | Can the decision be enforced, or the action blocked? | Enforcement | [07](07-enforcement.md) |
| 4 | Does it need a human? | Human oversight and approvals | [08](08-human-oversight.md) |
| 5 | Can the decision and outcome be independently audited? | Evidence | [09](09-audit-and-evidence.md) |

## 1.2 What Prudent is not

Prudent does not cover any of the following:
- building, orchestrating, hosting or managing agents;
- hosting LLMs;
- an observability dashboard;
- a GRC questionnaire tool.

The agent appears in Prudent only as an **identity in the actor chain**. The minimal registry entry is an id, the owning tenant, an issuer or client binding, a status, and an optional runtime attestation. Agent lifecycle, versions, deployments, prompts and evaluation stay out of scope (ADR-003). Research supports keeping this boundary:
- NIST's NCCoE agent identity concept paper (February 2026 draft) explores *existing* standards (OAuth, OIDC, SPIFFE, SCIM, NGAC, MCP) rather than proposing a new agent identity scheme [V].
- Microsoft (Agent 365) and Okta already sell agent *management* [V/S].

## 1.3 The central idea

> Authority is computed outside the model, at the moment of action, from verifiable identity and delegation, and the decision is only as good as the place it is enforced and the evidence it leaves behind.

The current market has three gaps that this idea addresses ([12](12-competitive-landscape.md)):

1. **Decisions at the action, not the token.**
   - Okta Cross App Access / Agent SSO and Microsoft Entra Conditional Access for agents decide when a token is issued [V].
   - Gateways (Kong, Cloudflare, agentgateway, AWS AgentCore Policy) decide per tool, mostly on identity and tool name [V].
   - Prudent decides **per action, on its parameters**: amount, counterparty, data class, purpose, cumulative limits, under a specific delegated mandate.
2. **More than allow and deny.** Prudent returns `permit`, `deny`, `require_approval`, `require_step_up` or `restrict`, with obligations. The enforcement point must honour these and report back on them.
3. **Evidence that does not require trusting Prudent.** Each record links:
   - the identity chain;
   - the policy version;
   - the input digest;
   - the decision;
   - the approver;
   - the enforcement acknowledgement;
   - the execution outcome.

   Records are hash-chained per tenant, checkpointed, signed, timestamped by an RFC 3161 authority, held in WORM storage, and verifiable by an open-source offline verifier.

## 1.4 Architectural summary

```mermaid
flowchart LR
  subgraph Customer["Customer environment (any industry)"]
    AG[AI agent / AI-powered app]
    PEP1[Prudent SDK guard<br/>in resource-owner service]
    PEP2[Gateway adapter<br/>ext_authz / MCP]
    SYS[(Business system:<br/>payments, EHR, commerce, SaaS admin)]
  end
  subgraph Prudent["Prudent platform (modular monolith)"]
    API[API app<br/>AuthZEN + native decision API<br/>approvals, policy, evidence APIs]
    WK[Worker app<br/>outbox relay, approval timers,<br/>evidence sealing, webhooks, reconciliation]
    PG[(PostgreSQL<br/>RLS per tenant)]
    RD[(Redis<br/>replay cache, invalidation, job wake-ups)]
    KMS[[KMS: signing keys]]
    WORM[(Object storage<br/>compliance-mode lock)]
    TSA[[RFC 3161 TSA]]
  end
  APPROVER((Human approver))
  AG -->|request action| PEP1
  AG -->|tool call| PEP2
  PEP1 -->|decision request| API
  PEP2 -->|decision request| API
  API -->|decision + signed decision token| PEP1
  PEP1 -->|execute only on permit| SYS
  PEP1 -->|execution report| API
  API --- PG
  WK --- PG
  API --- RD
  WK --> WORM
  WK --> TSA
  API --> KMS
  WK -->|notify| APPROVER
  APPROVER -->|approve / reject + step-up| API
```

**Shape [R]:** a TypeScript **modular monolith** with two deployables, `api` and `worker`, sharing domain packages and one PostgreSQL database (ADR-001, ADR-002).

**Responsibilities:**
- **Policy evaluation:** **Cedar**, embedded in-process through `@cedar-policy/cedar-wasm`, behind a `PolicyEngine` port. A Prudent decision layer turns tiered Cedar results into five outcomes (ADR-005).
- **Decision API:** compatible with **OpenID AuthZEN Authorization API 1.0**, a Final specification since January 2026 [V], with Prudent extensions in `context` (ADR-012).
- **Identity:** RFC 8693 token exchange semantics, RFC 9396 authorization details, sender-constrained tokens, and a server-side delegation record checked on every decision (ADR-003).
- **Approvals:** a PostgreSQL state machine is the authority. Approvals are bound to a canonical action digest. Timers are BullMQ wake-ups plus a sweeper; Temporal is deferred (ADR-007).
- **Evidence:** per-tenant hash chains written in the same transaction as the state change, Merkle checkpoints in C2SP signed-note format, RFC 3161 timestamps, and sealed segments in object storage under compliance-mode lock (ADR-010).
- **Tenant isolation:** PostgreSQL row-level security under separate database roles, beneath application scoping (ADR-004).

## 1.5 The financial-services pilot, and why it is not a limitation

Financial services is the first validation scenario. Mandates, limits, four-eyes approval and audit evidence are already regulatory norms there, and the PSD2 "dynamic linking" principle (authentication bound to amount and payee) maps directly onto Prudent's action-bound approval [S, analogy]. The domain model contains no payment concepts:
- an "amount" is a typed attribute of an action in the tenant's action catalogue;
- a "payee" is a resource attribute;
- limits are generic counters.

Healthcare, e-commerce and enterprise SaaS run on the same model ([14](14-case-studies.md)).

## 1.6 Document map

| Deliverable | Document |
|---|---|
| 1 Product and architecture overview | this file |
| 2 System context and component architecture | [02](02-system-context-and-components.md) |
| 3 Domain model | [03](03-domain-model.md) |
| 4 Identity and delegation | [04](04-identity-and-delegation.md) |
| 5 Tenant isolation | [05](05-tenant-isolation.md) |
| 6 Policy decision | [06](06-policy-decision.md) |
| 7 Enforcement | [07](07-enforcement.md) |
| 8 Human oversight | [08](08-human-oversight.md) |
| 9 Audit and evidence | [09](09-audit-and-evidence.md) |
| 10 Integration architecture | [10](10-integration-architecture.md) |
| 11 Threat model | [11](11-threat-model.md) |
| 12 Competitive landscape | [12](12-competitive-landscape.md) |
| 13 Standards and framework assessment | [13](13-standards-assessment.md) |
| 14 Four case studies | [14](14-case-studies.md) |
| 15 Repository structure | [15](15-repository-structure.md) |
| 16 Architecture Decision Records | [adr/](adr/README.md) |
| 17 Implementation roadmap | document 17 (never written) |
| 18 Quality and acceptance criteria | document 18 (never written) |
| Final review and decisions needed | document 20 (never written) |
