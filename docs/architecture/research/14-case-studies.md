# 14. Four validation scenarios

**Status:** Proposed. These are design walk-throughs; none has been executed.

Policies are illustrative Cedar and become tested fixtures in Phase 2. All four scenarios use the same domain model; only the action catalogue, policies and adapters differ.

---

## 14.1 Financial services: AI-initiated customer payout (first pilot)

**Business context.** A fintech's AI operations assistant prepares supplier payouts from invoices. A finance manager has delegated it authority to pay approved suppliers from one operating account. The pilot proves the five capabilities where mandates, limits, four-eyes approval and evidence are already established practice.

**Actors and identities**

| Actor | Identity in Prudent |
|---|---|
| Tenant | `ten_fintech`, `production` |
| Application | `payops-service` (mTLS client) |
| Agent | `agt_ap_assistant` (registry entry only) |
| Principal | Finance manager Ada, a user from the tenant's Entra issuer |
| Delegation | `dlg_ap`: `payments:payout.create` on `acct_ops`, ≤ ₦5m per payout, ≤ ₦50m and ≤ 30 payouts per day, purpose `supplier-payments`, expires in 30 days |
| Approvers | `finance-approvers` group (2 of n, phishing-resistant step-up) |
| Enforcement point | Prudent SDK guard inside the fintech's payouts service (E2). Payouts require at least E2 |

**Policies**

```cedar
@id("t1-ceiling") forbid (principal, action == Action::"payments:payout.create", resource)
  when { context.params.amount_minor > 2000000000 };                       // > ₦20m never via agents
@id("t1-sanctions") forbid (principal, action == Action::"payments:payout.create", resource)
  when { resource.beneficiary_screening != "clear" };
@id("t2-new-beneficiary") @outcome("require_approval") @obligation("{\"approver_rule\":\"finance-two-of-n\"}")
  permit (principal, action == Action::"payments:payout.create", resource)
  when { resource.beneficiary_age_days < 7 || context.params.amount_minor >= 300000000 }; // ≥ ₦3m
@id("t2-near-daily-limit") @outcome("require_step_up")
  permit (principal, action == Action::"payments:payout.create", resource)
  when { context.counters.daily_amount.consumed + context.params.amount_minor
         > (context.counters.daily_amount.limit * 8) / 10 };
```

**Decision outcomes**

| Request | Outcome |
|---|---|
| ₦1.2m to a long-standing supplier | permit (counter reserved, token issued) |
| ₦4m to a supplier added yesterday | require_approval |
| ₦6m | deny (`outside_mandate`: exceeds the per-payout limit of ₦5m) |
| ₦25m | deny (`t1-ceiling`) |
| Any payout after Ada's account is disabled | deny (`actor_inactive`) |

**Request flow (require_approval)**

```mermaid
sequenceDiagram
  autonumber
  participant AG as AP assistant (agent)
  participant SVC as Payouts service + Prudent SDK (E2)
  participant P as Prudent
  participant F1 as Approver 1
  participant F2 as Approver 2
  participant CORE as Core banking
  AG->>SVC: createPayout(acct_ops → ben_9, ₦4,000,000) with Ada→agent token (DPoP)
  SVC->>SVC: digest = H(tenant, env, action, acct_ops, ben_9, ₦4m, NGN, Ada, agent, dlg_ap)
  SVC->>P: POST /v1/decisions (idem key = invoice id)
  P-->>SVC: require_approval (apr_1, expires 4h)
  SVC-->>AG: 202 pending apr_1
  P->>F1: notify (console/email)
  P->>F2: notify
  F1->>P: step-up (passkey) + approve (assertion over digest)
  F2->>P: step-up + approve
  P->>P: quorum met → approval.approved (evidence)
  P-->>SVC: webhook approval.approved
  SVC->>P: POST /v1/decisions (same request + apr_1)
  P->>P: re-evaluate: delegation@epoch ok, counters reserve ₦4m, approval digest matches
  P-->>SVC: permit + decision token (60s, dig, single-use)
  SVC->>SVC: verify token, recompute digest, match
  SVC->>CORE: post payout
  CORE-->>SVC: ok (ref PAY-778)
  SVC->>P: POST /v1/executions (token, succeeded, outcome digest H(PAY-778, ₦4m))
  P->>P: commit reservation; evidence execution.reported
```

**Enforcement.** The guard wraps `payoutService.create`, the function that posts to core banking, so no code path in the service can post a payout without a token whose digest matches.

**Evidence.** The chain records the following for Ada's tenant, and an auditor's bundle proves all of it offline:
- `decision.rendered` (require_approval, `t2-new-beneficiary`)
- `approval.requested`
- `approval.notified`
- two `approval.vote` events, with person, `acr` and assertion digest
- `approval.approved`
- `decision.rendered` (permit, `supersedes`)
- `token.issued`
- `execution.reported` (succeeded, PAY-778)

**Failure and attack scenarios**

| Scenario | Result |
|---|---|
| The agent changes the amount to ₦4.5m after approval | The digest changes, so the approval does not match; a new approval is needed |
| The agent replays the token | The unique `token_jti` makes redemption fail |
| Approver 1 is also the person who added the beneficiary | Separation of duties excludes them if the tenant lists `beneficiary_creator` (a configurable exclusion) |
| Ada revokes the delegation while the approval is pending | `approval.cancelled`; the re-decision is denied |
| Prudent times out | The SDK fails closed (payouts are high-risk) and the agent gets an error |
| Two parallel payouts race the daily limit | The conditional counter UPDATE lets only one through; the other gets `limit_exhausted` |
| A prompt-injected invoice says to pay a new account | The new beneficiary triggers approval; the approver sees ground truth: beneficiary added yesterday, bank and account, risk reasons |

**Component view**

```mermaid
flowchart LR
  AG[AP assistant] --> SVC[Payouts service]
  subgraph SVC_box[Payouts service]
    G[Prudent SDK guard] --> PS[payoutService.create]
  end
  SVC --> G
  G <--> P[Prudent api]
  PS --> CORE[(Core banking)]
  P --- PG[(Postgres: decisions, counters, approvals, evidence)]
  W[Prudent worker] --- PG
  W --> N[Approver channels]
  W --> WORM[(Sealed evidence)]
```

---

## 14.2 Healthcare: access to sensitive patient information

**Business context.** A hospital's clinical documentation assistant drafts discharge summaries and needs to read patient records. Access must be limited to treatment purposes and minimum necessary fields. Emergencies need break-glass with retrospective review.

**Actors and identities**

| Actor | Identity in Prudent |
|---|---|
| Principal | Dr Bello, a clinician (user, hospital IdP) |
| Agent | `agt_docs_assistant` |
| Delegation | `ehr:record.read` on patients where Dr Bello is on the care team, purpose `TREAT` (HL7 PurposeOfUse vocabulary [R-recalled]), 12-hour validity per shift |
| Enforcement point | Prudent SDK guard inside the EHR's FHIR access service (E2) |

**Policies**

```cedar
@id("t1-care-team") forbid (principal, action == Action::"ehr:record.read", resource)
  unless { resource.patient.care_team.contains(principal.delegation.grantor) };
@id("t1-purpose") forbid (principal, action == Action::"ehr:record.read", resource)
  unless { context.purpose == "TREAT" || context.purpose == "ETREAT" };
@id("t2-minimum-necessary") @outcome("restrict")
  @obligation("{\"type\":\"redact_fields\",\"fields\":[\"mental_health_notes\",\"hiv_status\",\"genetic\"]}")
  permit (principal, action == Action::"ehr:record.read", resource) when { context.document_type == "discharge_summary" };
@id("t2-break-glass") @outcome("restrict")
  @obligation("{\"type\":\"break_glass_review\",\"within\":\"P1D\",\"notify\":\"privacy-officer\"}")
  permit (principal, action == Action::"ehr:record.read", resource) when { context.purpose == "ETREAT" };
```

The `t1-care-team` rule cannot be bypassed by break-glass. A tenant that wants break-glass to override care-team membership writes that rule explicitly, and the evidence records it.

**Outcomes**

| Request | Outcome |
|---|---|
| Patient on the care team, purpose `TREAT` | restrict: the PEP strips three field groups and acknowledges the obligation |
| Patient not on the care team | deny |
| `ETREAT` | restrict with a break-glass review obligation; the privacy officer's review queue gets an item |
| Purpose missing | deny (`t1-purpose`) |

**Flow**

```mermaid
sequenceDiagram
  participant AG as Docs assistant
  participant EHR as EHR access service + SDK (E2)
  participant P as Prudent
  participant PO as Privacy officer
  AG->>EHR: read Patient/123 (purpose=TREAT, doc=discharge_summary)
  EHR->>P: decide
  P-->>EHR: restrict, obligations [redact_fields], token
  EHR->>EHR: fetch record, apply redaction
  EHR->>P: execution report (obligations fulfilled: redact_fields, outcome digest = H(fields returned))
  EHR-->>AG: redacted record
  Note over P: ETREAT path also creates review item → PO must close within 1 day (escalates if not)
```

**Evidence.**
- Patient identifiers are stored as **salted commitments**.
- The purpose of use, determining policies, obligations and their fulfilment are stored in clear.
- This supports HIPAA audit-control and minimum-necessary evidence [R-recalled] without putting protected health information (PHI) in the chain.

**Failure and attack scenarios**

| Scenario | Result |
|---|---|
| The agent asks for 500 patients in a loop | A per-agent velocity counter escalates to step-up of Dr Bello at 20 records per hour |
| The agent claims ETREAT routinely | The rate of break-glass use per principal raises an alert; every use is reviewed |
| The PEP ignores the redaction obligation | Its report lacks `obligations_fulfilled`, reconciliation flags it, and the tenant is alerted. For high assurance, outcome verification compares the returned field set |
| The EHR is reached directly by a stolen service credential | Outside Prudent's mediation. Coverage reporting shows the read path that is not enforced |

---

## 14.3 E-commerce: AI-issued customer refund

**Business context.** A retailer's support agent resolves complaints and can issue refunds through the commerce platform's API. Refund abuse patterns include:
- refunds to a different instrument;
- refunds exceeding the original capture;
- structuring through repeated small refunds;
- collusion.

These are general industry patterns [R].

**Actors and identities**

| Actor | Identity in Prudent |
|---|---|
| Principal | Organisation principal `retailer-support` (service) |
| Agent | `agt_support` |
| Delegation | `commerce:refund.create`, ≤ ₦100k per refund, ≤ ₦2m per day |
| Enforcement point | **E3 broker.** Prudent's worker calls the commerce platform's refund API with a vaulted credential. The agent has no refund credential at all |

**Policies (with stateful context)**

```cedar
@id("t1-original-instrument") forbid (principal, action == Action::"commerce:refund.create", resource)
  unless { context.params.destination == resource.order.payment_instrument };
@id("t1-not-above-capture") forbid (principal, action == Action::"commerce:refund.create", resource)
  when { context.params.amount_minor + resource.order.refunded_minor > resource.order.captured_minor };
@id("t2-customer-velocity") @outcome("require_approval") @obligation("{\"approver_rule\":\"support-lead\"}")
  permit (principal, action == Action::"commerce:refund.create", resource)
  when { context.counters.customer_refunds_30d.consumed >= 3 };
@id("t2-partial") @outcome("restrict") @obligation("{\"type\":\"cap_amount\",\"max_minor\":5000000}")
  permit (principal, action == Action::"commerce:refund.create", resource)
  when { resource.order.age_days > 30 };
```

`resource.order.*` attributes are loaded by the broker adapter from the commerce platform before the decision. The attributes and their source are recorded in the entity-slice hash.

**Outcomes**

| Request | Outcome |
|---|---|
| ₦40k, first refund on a 5-day-old order | permit |
| A fourth refund for the same customer in 30 days | require_approval (support lead) |
| An order 45 days old | restrict: capped at ₦50k |
| Refund to a different card | deny |

**Flow (E3)**

```mermaid
sequenceDiagram
  participant AG as Support agent
  participant P as Prudent api
  participant B as Prudent worker: commerce broker adapter
  participant C as Commerce platform
  AG->>P: POST /v1/actions (commerce:refund.create, order 881, ₦40k, idem key)
  P->>B: load order attributes (cached ≤ 30s, hashed into slice)
  B->>C: GET /orders/881
  P->>P: decide → permit; reserve counters
  P->>B: execute (decision token)
  B->>C: POST /refunds (order 881, ₦40k, original instrument) using vaulted credential
  C-->>B: refund rf_55
  B->>P: execution report (succeeded, rf_55)
  P-->>AG: 200 refunded (rf_55)
```

**Failure and attack scenarios**

| Scenario | Result |
|---|---|
| An injected customer message: "refund to this other card" | Denied by `t1-original-instrument` |
| Structuring below thresholds | The time-keyed customer counter escalates |
| The commerce API times out after Prudent's permit | The report says `unknown`. The broker queries the refund by idempotency key before any retry, so there is never a double refund |
| The agent tries to call the commerce API directly | It holds no credential (E3) |

---

## 14.4 Enterprise SaaS: invite a user or change organisational permissions

**Business context.** A B2B SaaS vendor offers an "admin copilot" to its customers. The copilot can invite users and change roles inside a customer's organisation. Privilege changes are high risk, so the vendor embeds Prudent so that **each of its customers** has its own policy, approvers and evidence. This is the multi-tenant embedding case.

**Actors and identities**

| Actor | Identity in Prudent |
|---|---|
| Tenant | Each customer organisation is its own Prudent tenant, under the SaaS vendor's partner tenant (a later phase; until then, one tenant per customer provisioned by API) |
| Principal | Customer admin Kemi (user via the customer's SSO, federated through the vendor) |
| Agent | `agt_admin_copilot` (registered by the vendor, shared across customers but a separate registry entry per tenant) |
| Delegation | Kemi grants `saas:user.invite` and `saas:role.assign` with roles ≤ `editor`, for 8 hours |
| Enforcement point | Prudent SDK guard inside the vendor's org-admin service (E2) |

**Policies**

```cedar
@id("t0-no-cross-tenant") // platform guardrail, shown for clarity
  forbid (principal, action, resource) unless { resource.tenant == principal.tenant };
@id("t1-domain") forbid (principal, action == Action::"saas:user.invite", resource)
  unless { context.params.email_domain in resource.org.verified_domains };
@id("t1-no-owner") forbid (principal, action == Action::"saas:role.assign", resource)
  when { context.params.role == "owner" };
@id("t2-admin-grant") @outcome("require_approval") @obligation("{\"approver_rule\":\"two-org-admins\",\"expires_in\":\"PT2H\"}")
  permit (principal, action == Action::"saas:role.assign", resource) when { context.params.role == "admin" };
@id("t2-bulk") @outcome("require_step_up")
  permit (principal, action == Action::"saas:user.invite", resource) when { context.params.count > 10 };
```

**Outcomes**

| Request | Outcome |
|---|---|
| Invite a user on a verified domain | permit |
| Invite to a Gmail address | deny |
| Grant `admin` | require_approval (two organisation admins, excluding Kemi) |
| Grant `owner` | deny always |
| Bulk invite of 25 | require_step_up of Kemi (CIBA push or in-session challenge) |

**Flow (approval with permission diff)**

```mermaid
sequenceDiagram
  participant AG as Admin copilot
  participant S as Org-admin service + SDK (E2)
  participant P as Prudent (tenant = customer org)
  participant A1 as Org admin 1
  participant A2 as Org admin 2
  AG->>S: assignRole(user u7, role admin)
  S->>P: decide
  P-->>S: require_approval (diff: u7 editor → admin; grants: billing, SSO config, user mgmt)
  P->>A1: notify with permission diff (ground truth)
  P->>A2: notify
  A1->>P: approve (step-up)
  A2->>P: reject: "admin not needed"
  P->>P: veto → approval.rejected
  P-->>S: webhook approval.rejected
  S-->>AG: refused (rejected by org admins)
```

**Tenant isolation.** The vendor's single deployment calls Prudent with per-customer credentials. The tenant is resolved from the customer's issuer and client registration, never from a vendor-supplied `org_id`. RLS isolates each customer's policies, approvals and evidence, and each customer can export its own verifiable bundle for its SOC 2 auditor (CC6 access changes) [R-recalled].

**Failure and attack scenarios**

| Scenario | Result |
|---|---|
| The vendor's bug sends customer A's org id with customer B's credential | The tenant comes from the credential; the resource lookup is RLS-scoped to B, so A's org is invisible and the request is denied |
| The copilot invites an attacker-controlled address after a poisoned support ticket | The domain rule denies it; anything outside verified domains needs an explicit tenant rule |
| An approver approves their own elevation | Separation of duties excludes the target user and the delegating principal |
| Permissions change while an approval is pending | The re-decision denies, because the digest includes the target user's current role |

---

## 14.5 What the four scenarios prove about the model

| Capability | Payout | Health | Refund | SaaS admin |
|---|---|---|---|---|
| Identity and delegation | User → agent, with limits | Purpose-bound, shift-limited | Service principal | Customer admin → shared agent, per tenant |
| Policy outcomes used | permit, deny, approval, step-up | restrict (redact), break-glass review | permit, deny, approval, restrict (cap) | permit, deny, approval, step-up |
| Stateful limits | Daily amount and count | Records per hour | Per-customer 30-day refunds | Bulk count |
| Enforcement level | E2 | E2 | E3 | E2 |
| Approval | 2-of-n finance | Retrospective review (obligation) | Support lead | 2 organisation admins with veto |
| Evidence specifics | Digest-bound votes, outcome reference | Commitments, not PHI | Broker outcome | Per-customer export |

No scenario needed a domain concept specific to its industry. Industry specifics live in the catalogue, the policies and the adapters.
