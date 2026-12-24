# 3. Domain model

**Status:** Proposed. Names here are the ubiquitous language: code, APIs, evidence and documents use them as written.

## 3.1 Bounded contexts

| Context | Owns | Core invariant (where it is enforced) |
|---|---|---|
| Tenancy | Tenant, Environment, suspension state | Every tenant-scoped row has `tenant_id` and `environment`. Enforced by RLS and NOT NULL |
| Identity | Application, Agent, Principal, Delegation (mandate), IssuerRegistration, Credential (metadata only) | Tenant is resolved from a verified credential issuer, never from input. A delegation is attenuating: it never grants more than its grantor holds |
| Catalogue | ActionType, ResourceType, AttributeSchema, RiskClass, DataClass | An action request must validate against its ActionType's schema before evaluation |
| Policy | PolicySet, PolicyVersion, PolicyTier, ApproverRule (authoring side), PolicyTest | Versions are immutable and content-addressed. Exactly one *active* version per (tenant, environment, set). Activation needs validation, tests and, where it widens permissions, a second approver |
| Decisions | DecisionRequest, Decision, Obligation, DecisionToken, Reservation | One decision per (tenant, environment, idempotency key). A token is single-use and bound to the action digest |
| Limits | Counter, Window, Reservation | `consumed + reserved ≤ limit`. Enforced by a conditional atomic UPDATE and a CHECK constraint |
| Approvals | ApprovalRequest, ApprovalVote, ApproverAssignment, Escalation | Legal state transitions only. One vote per (request, person). Requester ≠ approver ≠ delegating principal, unless a policy explicitly allows otherwise. Votes are bound to the action digest |
| Enforcement | ExecutionReport, EnforcementPoint, EnforcementLevel | A report must reference a decision token. Reports are idempotent. Reconciliation flags decisions with no report |
| Evidence | EvidenceEvent, ChainHead, Checkpoint, Segment, EvidenceBundle, RetentionPolicy | Append-only, enforced by privileges and triggers. Gap-free `seq` per (tenant, environment) chain. `event_hash` covers `prev_hash` |

## 3.2 Core model

```mermaid
classDiagram
  direction LR
  class Tenant { id; name; status: active|suspended|closed; residency_region }
  class Environment { tenant_id; key: sandbox|production }
  class IssuerRegistration { tenant_id; issuer; jwks_uri; audiences; assurance: high|standard|low }
  class Application { id; tenant_id; client_id; credential_kind; cnf_thumbprint; status }
  class Agent { id; tenant_id; application_id; external_ref; status: active|suspended; attestation? }
  class Principal { id; tenant_id; kind: user|service|organisation; idp_subject; idp_issuer; status }
  class Delegation { id; tenant_id; grantor_principal_id; grantee_agent_id; parent_delegation_id?; authorization_details; not_before; expires_at; epoch; status }
  class ActionType { id; tenant_id; key; resource_type; attribute_schema; risk_class; data_classes; failure_mode }
  class ResourceType { id; tenant_id; key; attribute_schema; sensitivity }
  class PolicySet { id; tenant_id; environment; name }
  class PolicyVersion { id; set_id; version; content_hash; tiers; status: draft|validated|active|retired; author; approver }
  class Decision { id; tenant_id; environment; idempotency_key; action_digest; actor_digest; outcome; obligations; determining_policies; policy_set_hash; entity_slice_hash; token_jti?; created_at }
  class Reservation { id; decision_id; counter_id; amount; state: held|committed|released }
  class Counter { id; tenant_id; key; window; limit; consumed; reserved }
  class ApprovalRequest { id; decision_id; action_digest; state; quorum; expires_at; escalate_at }
  class ApprovalVote { request_id; person_principal_id; verdict; acr; auth_time; signed_digest }
  class ExecutionReport { id; decision_id; token_jti; status; outcome_digest; enforcement_point_id; reported_at }
  class EvidenceEvent { tenant_id; environment; seq; prev_hash; event_hash; type; subject_ids; payload_commitments; created_at }
  class Checkpoint { id; origin; tree_size; root_hash; signature; tsa_token; segment_uri }

  Tenant "1" --> "*" Environment
  Tenant "1" --> "*" IssuerRegistration
  Tenant "1" --> "*" Application
  Application "1" --> "*" Agent
  Tenant "1" --> "*" Principal
  Principal "1" --> "*" Delegation : grants
  Agent "1" --> "*" Delegation : receives
  Delegation "0..1" --> "*" Delegation : sub-delegates (attenuated)
  ActionType "*" --> "1" ResourceType
  PolicySet "1" --> "*" PolicyVersion
  Decision "1" --> "0..1" ApprovalRequest
  ApprovalRequest "1" --> "*" ApprovalVote
  Decision "1" --> "*" Reservation
  Reservation "*" --> "1" Counter
  Decision "1" --> "0..*" ExecutionReport
  EvidenceEvent "*" --> "1" Checkpoint : sealed by
```

## 3.3 Key value objects

**ActorContext** is built once per request by `identity` and is immutable after that. Its fields are listed in [04 §4.3](04-identity-and-delegation.md#43-the-actor-context).

**ActionRequest** fields:
- `action` (catalogue key, e.g. `payments:payout.create`);
- `resource` (`type`, `id`, attributes);
- `parameters` (validated against the ActionType schema);
- `context` (purpose of use, channel, client IP, risk signals, taint flags);
- `idempotency_key`.

**ActionDigest** is `SHA-256(JCS({tenant, environment, action, resource.type, resource.id, parameters, actor.principal, actor.agent, delegation_id}))`. JCS is the RFC 8785 JSON canonicalisation scheme; this RFC is to be re-verified before implementation.
- It is the anchor for decision tokens, approvals and execution reports.
- If any bound field changes, the digest changes, and every token or approval bound to the old digest stops matching. This is the generalised form of PSD2 dynamic linking.
- Fields that legitimately vary per attempt (timestamps, trace ids) are excluded.

**Outcome** is one of `permit | restrict | require_step_up | require_approval | deny`. Outcomes are combined on a lattice: `deny > require_step_up > require_approval > restrict > permit` (ADR-005).

**Obligation** is a typed instruction the enforcement point must fulfil and acknowledge in its execution report. Examples:
- `cap_amount(max)`
- `redact_fields([...])`
- `read_only`
- `notify(principal)`
- `log_purpose`
- `break_glass_review(within)`

An obligation the enforcement point does not understand means the PEP must not execute (fail-closed).

**EnforcementLevel** describes how the decision is enforced:
- `E3_broker`: Prudent executes with its own vaulted credential.
- `E2_resource`: a PEP in the resource owner's service verifies the token.
- `E1_gateway`: a gateway PEP.
- `E0_advisory`: an in-agent hook.

The level is recorded on every decision and every report. It is part of the evidence, so a decision is never presented as stronger than its enforcement ([07](07-enforcement.md)).

## 3.4 Lifecycles

**Decision and execution**

```mermaid
stateDiagram-v2
  [*] --> Rendered
  Rendered --> AwaitingApproval: outcome = require_approval
  Rendered --> AwaitingStepUp: outcome = require_step_up
  Rendered --> Issued: outcome ∈ {permit, restrict} (token minted, reservations held)
  Rendered --> Closed: outcome = deny
  AwaitingApproval --> Rendered: approved → re-evaluate (new decision, linked)
  AwaitingApproval --> Closed: rejected | expired | cancelled
  AwaitingStepUp --> Rendered: step-up satisfied → re-evaluate (new decision, linked)
  AwaitingStepUp --> Closed: abandoned (TTL)
  Issued --> Executed: execution report = succeeded (reservations committed)
  Issued --> Failed: execution report = failed (reservations released)
  Issued --> Unreported: token TTL elapsed, no report (reservations released, alert)
  Executed --> [*]
  Failed --> [*]
  Unreported --> [*]
  Closed --> [*]
```

**Rule:** approval and step-up never turn an *old* decision into a permit. They create a **new decision**, linked by `supersedes_decision_id` and evaluated against current policy, delegation and counters. The approval votes are bound to the same action digest. This closes the stale-approval gap: what was approved is re-validated at execution, never assumed still true [R].

**Approval request**

```mermaid
stateDiagram-v2
  [*] --> Pending
  Pending --> Pending: vote approve (quorum not met)
  Pending --> Approved: vote approve (quorum met)
  Pending --> Rejected: any vote reject (veto)
  Pending --> Escalated: escalate_at reached
  Escalated --> Approved
  Escalated --> Rejected
  Escalated --> Expired: expires_at reached
  Pending --> Expired: expires_at reached
  Pending --> Cancelled: requester cancels | delegation revoked | agent suspended | policy forbids now
  Approved --> Consumed: re-evaluated decision issued a token
  Approved --> Lapsed: re-evaluation denied (state changed)
  Consumed --> [*]
  Lapsed --> [*]
  Rejected --> [*]
  Expired --> [*]
  Cancelled --> [*]
```

**Delegation:** `active → suspended → active | revoked`, and `active → expired`. Each change increments `epoch`, publishes a cache invalidation, and cancels pending approvals that reference the delegation. A delegation's *children* are revoked with it, because revocation must reach every derived authority [R].

**Policy version:** `draft → validated (schema + tests pass) → active (activation event) → retired`. Activation runs in one transaction: retire the previous version, activate the new one, and append evidence `policy.activated` with both content hashes and the approver.

## 3.5 Persistence sketch (PostgreSQL)

**Tenant scoping:**
- Every tenant table carries `tenant_id uuid NOT NULL` and `environment text NOT NULL CHECK (environment IN ('sandbox','production'))`.
- Each such table has an RLS policy `USING (tenant_id = current_setting('app.tenant_id')::uuid AND environment = current_setting('app.environment'))`.
- Primary keys are UUIDv7.

**Append-only tables:** `decisions`, `execution_reports`, `approval_votes`, `evidence_events` and `checkpoints`. For each:
- the app role holds INSERT and SELECT only;
- a `BEFORE UPDATE OR DELETE` trigger raises;
- the owner role is separate.

**Mutable state tables:** `approval_requests`, `counters`, `reservations` and `delegations`. Changes are made only through conditional `UPDATE … WHERE state = $expected RETURNING`, and each transition appends an evidence event in the same transaction.

**Partitioning:**
- `decisions` and `evidence_events` are range-partitioned by month on `created_at`. Retention drops whole partitions only after they have been sealed and exported (ADR-010).
- No hash partitioning by tenant: fixed hash partitions complicate primary keys for little benefit at this scale [R].

**Counters:**
- Enforced by `CHECK (consumed >= 0 AND reserved >= 0 AND consumed + reserved <= limit_value)`.
- A reservation is `UPDATE counters SET reserved = reserved + $n WHERE id = $id AND consumed + reserved + $n <= limit_value RETURNING`. Zero rows returned means the limit is exhausted, which is the database acting as arbiter [R].
