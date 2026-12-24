# 6. Policy decision architecture

**Status:** Proposed. See ADR-005 (engine) and ADR-012 (API).

## 6.1 Responsibilities

The policy decision point (PDP) does five things:
- takes an `ActorContext` and an `ActionRequest`;
- loads the active policy version and an **entity slice**, meaning exactly the entities and attributes the decision needs;
- evaluates;
- combines the result into one outcome with obligations;
- writes an immutable decision record.

It does not execute anything and it does not hold anyone's credentials. Execution belongs to enforcement ([07](07-enforcement.md)).

## 6.2 Engine choice (summary of ADR-005)

| Need | OPA / Rego | Cedar | Cerbos | OpenFGA / SpiceDB |
|---|---|---|---|---|
| ABAC on amounts, time and environment | Strong | Strong, typed | Strong (CEL) | Weak |
| Non-boolean outcomes | Native (any JSON) | No (needs a wrapper) | Advisory outputs | Tri-state, but only for missing context |
| Formal analysis of policy changes | No | **Yes**: SMT, Lean-verified symbolic compiler [V] | No | No |
| Safe for tenant-authored policy | Weak: global `data`, cost is unbounded | **Strong**: schema-validated, no I/O, bounded | Moderate | n/a |
| Embedding from Node | Wasm package stale since Nov 2024 [V]; a sidecar in practice | **In-process `@cedar-policy/cedar-wasm` 4.16.0, published 16 Dec 2026** [V] | Sidecar | Remote |
| Governance | CNCF graduated; maintainers moved to Apple in Aug 2025, governance unchanged [V] | CNCF sandbox since Oct 2025, AWS-led [V] | Vendor | CNCF incubating / vendor |

**Recommendation [R]:** use Cedar in-process behind a `PolicyEngine` port, with a Prudent **tier combiner** that produces the five outcomes. OPA can be added later as an adapter for tenants who need data-heavy policy. ReBAC (OpenFGA or SpiceDB) is not in the first release: delegation edges live in Postgres and enter Cedar as entity parents.

**Honest trade-off:** AWS AgentCore Policy uses Cedar for agent tool policy and has been GA since 3 March 2026 [V]. That validates the language, but "we use Cedar" will not differentiate Prudent. The differentiation lies in the outcome lattice, delegation, approvals and evidence.

## 6.3 Tiers and the outcome lattice

Each tier is a separate Cedar `PolicySet`, evaluated against the same request and entity slice.

| Tier | Owner | Content | Combining rule |
|---|---|---|---|
| 0 Platform guardrails | Prudent (not editable) | Forbid-only. Examples: cross-tenant references, inactive actors, an expired or epoch-stale delegation, agents writing delegations, low-assurance callers on `critical` actions, actions not in the catalogue | Any satisfied forbid → **deny** |
| 1 Tenant hard rules | Tenant | Permits (ceilings) and forbids (e.g. sanctioned counterparties, outside business hours in production) | No permit → **deny**. Any forbid → **deny** |
| 2 Escalation rules | Tenant | Permit-shaped rules annotated `@outcome("require_approval" \| "require_step_up" \| "restrict")` and `@obligation(...)` | Each *satisfied* rule raises the outcome; obligations are merged |
| 3 Delegation grants | Generated from delegation records via Cedar templates | The mandate's actions, resources and per-action limits | Required to permit any agent action: no satisfied grant → **deny** (`outside_mandate`) |

The final outcome is the lattice maximum: `deny > require_step_up > require_approval > restrict > permit`. When several `restrict` rules fire, their obligations are merged by taking the most restrictive value. For example, `cap_amount` takes the minimum. Obligations that cannot be merged produce a `deny` with reason `obligation_conflict`.

**Errors are not skips.** Cedar skips a policy whose evaluation errors [V], and an evaluator that skips malformed policies does the same. Either way an active policy can to silently stop constraining anything. Prudent treats any evaluation error in tiers 0–2 as **deny** (`policy_error`) and raises a decision-quality alert. Schema validation at activation time makes such errors rare.

### Example policies (illustrative Cedar)

```cedar
// Tier 0 — platform guardrail
@id("t0-agent-cannot-delegate")
forbid (principal is Prudent::Agent, action in Prudent::Action::"delegation.write", resource);

// Tier 1 — tenant ceiling: no single payout above ₦50m in production
@id("t1-payout-ceiling")
forbid (principal, action == Action::"payments:payout.create", resource)
when { context.environment == "production" && context.params.amount_minor > 5000000000 };

// Tier 2 — escalation: new beneficiaries or amounts ≥ ₦5m need approval by finance
@id("t2-payout-approval")
@outcome("require_approval")
@obligation("{\"approver_rule\":\"finance-two-of-n\",\"expires_in\":\"PT4H\"}")
permit (principal, action == Action::"payments:payout.create", resource)
when { context.params.amount_minor >= 500000000 || resource.beneficiary_age_days < 2 };

// Tier 3 — template instantiated per delegation
@id("t3-delegation-template")
permit (principal == ?principal, action == Action::"payments:payout.create", resource in ?resource)
when { context.params.amount_minor <= principal.delegation.per_action_max_minor
       && context.now < principal.delegation.expires_at };
```

These are design sketches, not tested policies. Syntax is checked against the Cedar schema in Phase 2.

## 6.4 Stateful limits (counters)

Velocity and cumulative limits, such as "₦200m per day per delegation" or "20 refunds per agent per hour", cannot be pure functions of the request. Prudent handles them in two parts:

1. **Before Cedar evaluation:** the `limits` module reads the counter state and adds `context.counters.<key>.{consumed, reserved, limit}` to the request, so a policy can escalate *as a limit approaches*.
2. **After a permit or restrict:** it **reserves** atomically with a conditional `UPDATE`, where zero rows means the limit is exhausted.
   - If the reservation fails, the outcome becomes `deny` (`limit_exhausted`).
   - Reservations are committed by a successful execution report, and released by failure or token expiry.

**Windows are time-keyed.** A counter keyed on something the policed behaviour can freeze is not a limit [R].

## 6.5 Entity slice

The entity slice is the minimal set of Cedar entities for one decision:
- principal and agent;
- the delegation chain (as parents);
- the resource and its owner;
- counter values;
- tenant attributes.

It is assembled by `decisions` from Postgres. It is hashed (`entity_slice_hash`) and stored with the decision, so the evidence shows *what Prudent knew* when it decided. This matters for liability (document 20 (never written)). Personal data in the slice is stored as salted commitments, not plaintext, by default ([09](09-audit-and-evidence.md)).

## 6.6 Policy lifecycle and change control

```mermaid
flowchart LR
  A[Author edits draft] --> V[Validate against tenant schema<br/>cedar validate]
  V --> T[Run policy tests<br/>fixtures: expected outcomes]
  T --> D[Diff analysis vs active<br/>symbolic: widening? Phase 2b]
  D --> S[Shadow / simulate<br/>replay recorded decisions]
  S --> R{Widens permissions?}
  R -->|yes| AP[Second approver required<br/>SoD: author ≠ approver]
  R -->|no| ACT[Activate]
  AP --> ACT
  ACT --> E[(evidence: policy.activated<br/>old hash → new hash, approver)]
```

- **Versions are immutable** and identified by `content_hash` = SHA-256 of the canonical bundle (all tiers, schema and annotations). Every decision records the `policy_set_hash`.
- **Tests:** each policy set carries fixture cases (request → expected outcome). Activation is refused unless all pass.
- **Symbolic diff (Phase 2b):** `cedar-policy-symcc` checks equivalence, subsumption and always-deny [V]. Version 0.1.x is young tooling [S]. It runs as a Rust job in CI or a worker container, never on the request path. A change that *widens* what is permitted requires a second approver. This is asymmetric governance (four eyes on loosening, one on tightening), made mechanical [R].
- **Shadow mode:** a candidate version can be evaluated alongside the active one. Its decisions are recorded (`decision.shadow`) but not enforced. Shadow mode is only useful with a decision log to compare against; Prudent has one from Phase 2 [R].
- **Simulation and backtest share the enforcing code.** They call the same `decide()` with a `dryRun` flag that suppresses reservations, tokens and evidence chain writes. A backtest reports its bounds [R].

## 6.7 Decision API

The AuthZEN 1.0-compatible endpoint (ADR-012) takes a request and returns a decision.

**Request** (`POST /access/v1/evaluation`, with the credential in the Authorization header):

```json
{
  "subject":  { "type": "agent", "id": "agt_…" },
  "action":   { "name": "payments:payout.create",
                "properties": { "amount_minor": 750000000, "currency": "NGN" } },
  "resource": { "type": "payments:account", "id": "acct_123",
                "properties": { "beneficiary_id": "ben_9" } },
  "context":  { "purpose": "supplier-payments", "idempotency_key": "…",
                "taint": ["untrusted_content_in_prompt"] }
}
```

**Response:**

```json
{
  "decision": false,
  "context": {
    "prudent": {
      "decision_id": "dec_01J…",
      "outcome": "require_approval",
      "reasons": [{ "code": "t2-payout-approval", "tier": 2 }],
      "obligations": [],
      "approval": { "request_id": "apr_…", "status_url": "/v1/approvals/apr_…", "expires_at": "…" },
      "policy_set_hash": "sha256:…",
      "enforcement_level_required": "E2_resource"
    }
  }
}
```

- `decision` is `true` only for `permit` and `restrict`, so a plain AuthZEN PEP that ignores `context` stays safe: it treats everything else as deny.
- The native API (`POST /v1/decisions`) returns the same body plus the **decision token** ([07](07-enforcement.md)).
- Batch evaluation (AuthZEN `evaluations`) is supported for list filtering, but never mints tokens.

## 6.8 Latency budget [A]

The latency targets are assumptions until measured in Phase 2:
- server-side decision p99 ≤ 25 ms, excluding network, at the pilot load;
- Cedar evaluation p99 ≤ 5 ms on slices of up to about 200 entities.

The decision path makes no outbound calls by default. Introspection is opt-in, only for high-risk action classes, and carries an explicit timeout.

If Cedar Wasm misses the budget on realistic slices, the fallbacks in order are:
1. a smaller slice;
2. a precompiled policy cache;
3. a native Cedar sidecar over a local socket.
