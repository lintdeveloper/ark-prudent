# 11. Threat model

**Status:** Proposed. This is a design-time model. It must be revisited at every phase exit (document 17 (never written)).

**Method:**
- **STRIDE** applied per trust boundary (TB1–TB5, [02](02-system-context-and-components.md)).
- Each threat is cross-referenced to the OWASP Top 10 for Agentic Applications (ASI01–ASI10, published 9 December 2025 [V]), OWASP LLM Top 10 2025 (LLM01, LLM06 [V]), and MCP 2026-07-28 security guidance [V].
- OWASP's Agentic Threats & Mitigations T-numbers are *not* cited, because they could not be verified this session.

This threat model is written for Prudent from scratch.

## 11.1 Assets

| Asset | Why it matters |
|---|---|
| A1 Decision integrity | A wrong permit is a governance failure |
| A2 Delegation records | They define what agents may do |
| A3 Policy versions and their activation | They define the rules |
| A4 Approval state and votes | Human oversight |
| A5 Evidence chain, checkpoints, keys | Trust in the record |
| A6 Signing keys (decision, checkpoint, bundle) | They forge or verify everything else |
| A7 Tenant data in decision inputs | Personal and financial data |
| A8 Vaulted downstream credentials (E3 broker) | Direct access to customer systems |

## 11.2 STRIDE by boundary

| Boundary | S | T | R | I | D | E |
|---|---|---|---|---|---|---|
| TB1 Agent → PEP/Prudent | Stolen or forged agent token | Parameter change between decision and execution | Agent denies it acted | Prompt-injected exfiltration through allowed actions | Decision-request floods | Prompt injection drives privileged actions |
| TB2 PEP → Prudent | Rogue PEP | Forged execution report | PEP denies receiving a deny | Decision inputs leak in logs | Prudent outage blocks business | PEP skips enforcement |
| TB3 IdP → Prudent | Rogue issuer, JWKS poisoning | Token claim tampering | — | — | JWKS endpoint down | Tenant-confusion via issuer |
| TB4 Inside Prudent | Service impersonation | Policy or evidence tampering by an insider | — | Cross-tenant reads | Queue or DB exhaustion | Operator abuse |
| TB5 Anchors | Fake TSA | Rewritten WORM | — | — | TSA or storage outage | — |

## 11.3 Required threats

The fields for each threat are:
- **Surface:** the attack surface;
- **Impact:** what happens if it succeeds;
- **Prevent:** preventive controls;
- **Detect:** detection;
- **Recover:** recovery measures.

**T1 Compromised agent identity** (ASI03, ASI10)
- **Surface:** the agent runtime host; agent credentials.
- **Impact:** actions within the agent's delegations until it is detected.
- **Prevent:** sender-constrained, short-lived tokens (DPoP or mTLS); delegations bounded in amount, count and time; per-agent velocity counters; E2/E3 enforcement for high-risk classes.
- **Detect:** velocity and anomaly alerts (deny-rate spikes, new resource types, off-hours use); per-agent decision dashboards.
- **Recover:** the `agent.suspend` kill switch, which increments the epoch, so the next decision is denied, pending approvals are cancelled and outstanding tokens are refused; evidence export for incident review.

**T2 Stolen credentials** (ASI03, MCP token theft)
- **Surface:** tokens in transit or at rest, API keys, refresh tokens.
- **Impact:** impersonation within the token's audience and lifetime.
- **Prevent:** DPoP/mTLS binding; audience restriction (RFC 8707); TTL of 5 minutes or less; API keys hashed at rest with prefix and checksum so secret scanners recognise them; `assurance: low` for API keys, which tier-0 policy blocks from `critical` actions; refresh-token reuse detection.
- **Detect:** DPoP proof failures; `jti` replays; use of one key from a new IP or ASN.
- **Recover:** revoke; session-kill watermark; rotation with a zero grace window on compromise.

**T3 Prompt injection leading to unauthorised action** (LLM01, ASI01, ASI02)
- **Surface:** content the agent reads.
- **Impact:** the agent requests harmful actions.
- **Prevent:**
  - authority is computed outside the model, so injection cannot widen a delegation;
  - parameter-level policy (amount, counterparty, data class);
  - a `taint` context attribute (`untrusted_content_in_context`) that tier-2 rules can escalate on;
  - human approval for high-impact actions, with ground-truth rendering.
- **Detect:** spikes in `outside_mandate` denies; anomalous counterparty patterns.
- **Recover:** suspend the agent; reverse through compensating actions (customer side); evidence shows exactly what was permitted and why.
- **Residual:** injection itself is not detected by Prudent; impact is bounded by the mandate.

**T4 Privilege escalation** (LLM06, ASI03)
- **Surface:** delegation creation; policy authoring; the admin API.
- **Impact:** an agent or user gains authority it was not given.
- **Prevent:**
  - delegations attenuate, checked at creation and again at decision time;
  - the agent cannot write delegations (tier 0, and no API route accepts an agent credential for it);
  - admin roles are separate from approvers;
  - a policy change that widens permissions needs a second approver.
- **Detect:** symbolic diff report (Phase 2b); `policy.activated` events streamed to the tenant SIEM.
- **Recover:** roll back to the previous version by activating a new version with the old content; the evidence shows the window.

**T5 Delegation abuse / confused deputy** (MCP confused deputy, ASI03)
- **Surface:** proxies and gateways acting with their own credentials; token passthrough.
- **Impact:** the agent acts with the PEP's or gateway's privileges instead of the user's.
- **Prevent:**
  - **no token passthrough**: the MCP gateway gets a downstream token for each hop, and broker credentials are audience-bound per tenant and action class;
  - every decision names the principal *and* the agent;
  - per-client consent for the MCP gateway, as the MCP specification requires [V].
- **Detect:** decisions where principal and resource owner mismatch; broker use without a matching decision.
- **Recover:** revoke the broker credential; rotate the vault entry.

**T6 Cross-tenant access** (multi-tenancy)
- **Surface:** the API, the database, caches, jobs, evidence export.
- **Impact:** a data breach, and corrupted decisions.
- **Prevent:** the eight layers in [05](05-tenant-isolation.md): tenant taken from the issuer, RLS with transaction-local settings, separate roles, the branded `TenantScope`, tenant-prefixed cache keys, jobs re-scoped from their rows, AAD-bound encryption, and the tier-0 cross-tenant forbid.
- **Detect:** a fitness test and a continuous cross-tenant canary that tries to read another tenant's data and expects zero rows (F-04, document 18 (never written)).
- **Recover:** incident process; per-tenant key rotation.

**T7 Policy tampering** (SOC 2 CC8.1, ISO 42001 A.2)
- **Surface:** the policy API, the database, the deploy pipeline.
- **Impact:** silent permission widening.
- **Prevent:**
  - immutable, content-hashed versions;
  - activation only through a single transaction that also writes evidence;
  - separation of duties between author and approver for widening changes;
  - the `prudent_app` role cannot UPDATE `policy_versions`;
  - every decision records `policy_set_hash`.
- **Detect:** the verifier recomputes the hash from the bundle source; any decision whose hash matches no activated version raises an alert.
- **Recover:** activate the last good version.

**T8 Approval bypass** (LLM06, EU AI Act Art. 14)
- **Surface:** the PEP, the approval API, direct backend access.
- **Impact:** a high-risk action executes without oversight.
- **Prevent:**
  - an approval never yields a permit directly: re-decision is required, and the token is bound to the digest;
  - votes are unique per person, enforced by an index;
  - the approver is human, step-up authenticated, with separation of duties by person;
  - the minimum enforcement level per action class means an E0 path is denied.
- **Detect:** reconciliation of executions without tokens (E2/E3 outcome verification); `decision.unreported`.
- **Recover:** evidence of the bypass path; move that action class to E2/E3.

**T9 Approver social engineering and fatigue** (ASI09)
- **Surface:** the approval UI and channels.
- **Impact:** a human approves a harmful action.
- **Prevent:** canonical rendering; the agent narrative labelled untrusted; friction on high-value approvals; approver rate limits; risk-tiered routing.
- **Detect:** approver behaviour metrics (approve rate, time to approve).
- **Recover:** cancel pending approvals in bulk; suspend the agent.

**T10 Replay attacks** (MCP state-handle hijack, PSD2 analogy)
- **Surface:** decision requests, tokens, votes, webhooks, execution reports.
- **Impact:** duplicate effects.
- **Prevent:**
  - idempotency keys scoped by `(tenant, env, key)` with a request hash: the same key with a different body gets 422, and the *concrete* resource id is included in the hash, not the route template [R];
  - single-use decision tokens, enforced by a unique index;
  - a DPoP `jti` replay cache;
  - webhook timestamp tolerance;
  - WebAuthn challenge = digest.
- **Detect:** replay counters.
- **Recover:** none needed beyond refusal.

**T11 Audit manipulation** (NCCoE non-repudiation, AU-9/AU-10)
- **Surface:** the database, the worker sealer, keys, object storage.
- **Impact:** an untrustworthy record.
- **Prevent:** append-only privileges and triggers; per-tenant hash chains; signed, TSA-timestamped checkpoints; WORM segments; tenant-held checkpoints; KMS keys whose use is logged.
- **Detect:** the verifier, run continuously by Prudent and by tenants; checkpoint gaps; disagreement between the sealer and the tenant-held checkpoint.
- **Recover:** freeze the affected chain; rebuild from WORM segments; disclose to the tenant.
- **Residual:** the unsealed window of up to 5 minutes against a database superuser.

**T12 Malicious integrations / tool poisoning / rug pulls** (ASI04, ASI02, MCP)
- **Surface:** MCP servers, broker adapters, webhooks.
- **Impact:** an agent tricked into harmful tools, or exfiltration through a callback.
- **Prevent:**
  - a per-tenant tool and integration allowlist;
  - tool definitions pinned by hash, with a definition change treated as a policy event that requires re-approval;
  - SSRF-pinned outbound transport;
  - adapters run with least-privilege, audience-bound credentials;
  - adapter conformance tests.
- **Detect:** `list_changed` and definition-hash drift alerts.
- **Recover:** disable the integration; rotate its credentials.

**T13 Event processing failures** (ASI08)
- **Surface:** the outbox, queues, webhooks, timers.
- **Impact:** lost approvals or expiries, duplicate notifications, missing evidence.
- **Prevent:**
  - evidence is never on the async path (it is written in the same transaction);
  - the outbox relay uses `SKIP LOCKED` and a lease;
  - inbox tables make consumers idempotent;
  - timers are authoritative in Postgres, backed by a sweeper;
  - the dead-letter queue is a Postgres table.
- **Detect:** outbox-age, dead-letter-depth and sweeper-lag alerts.
- **Recover:** audited replay.

**T14 Prudent unavailability** (availability versus safety)
- **Surface:** the decision path.
- **Impact:** blocked business, or with fail-open configured, ungoverned actions.
- **Prevent:** two or more API replicas; the decision path depends only on Postgres and an optional Redis (it degrades to Postgres-only); `fail_open` only for low-risk classes, and visible when used.
- **Detect:** SLO burn alerts.
- **Recover:** runbooks; PEP-side uploads of fail-open evidence.

**T15 Key compromise** (A6)
- **Surface:** KMS, CI.
- **Impact:** forged tokens or checkpoints.
- **Prevent:** separate keys per purpose and per tenant (evidence); KMS-only signing, with no private keys on disk; JWKS rotation; CI has no signing permission.
- **Detect:** KMS usage anomalies; the verifier flags checkpoints signed by retired keys.
- **Recover:** rotate keys; re-sign future checkpoints. Past evidence stays verifiable through TSA tokens dated before the compromise.

## 11.4 Residual risks the tenant must own

- **Unmediated paths.** Prudent cannot govern actions that do not pass through a PEP. The enforcement coverage metric shows the mediated share per action type.
- **Over-broad delegations or policies** configured by the tenant.
- **E0 enforcement** for any action class the tenant leaves there.
- **Human error by approvers.**
