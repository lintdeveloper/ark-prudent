# 8. Human oversight architecture

**Status:** Proposed. See ADR-007.

## 8.1 Principles

1. **Approve *this* action, not *an* action.** Every vote is bound to the action digest, so any parameter change voids it. This applies the PSD2 dynamic-linking idea (authentication specific to amount and payee [S]) to any action.
2. **Approval does not convert a decision; it allows a re-decision.** After quorum, Prudent re-evaluates under current policy, delegation and counters. That catches revocations and consumed limits that happened while the request waited.
3. **People approve, not credentials.** Approvers must be human principals, step-up authenticated, and separated from the requester and the delegating principal, compared by person.
4. **Hold the effect, never execute speculatively.** While pending, nothing has happened. Counters are *not* reserved during the wait; they are reserved at re-decision, so an abandoned approval cannot strand capacity. This avoids a whole class of failed budget rollbacks [R].
5. **Show ground truth, not narrative.** The approver sees the canonical action rendered from the catalogue schema (amount, payee, record type, permission diff), plus policy reasons and actor chain. The agent's free-text justification is shown separately and labelled untrusted. This addresses OWASP ASI09 (Human-Agent Trust Exploitation) [V].

## 8.2 Approver rules

An approver rule is part of the policy version and named by the tier-2 obligation:

```yaml
id: finance-two-of-n
eligible:
  group: "finance-approvers"            # resolved from the tenant IdP claims or Prudent groups
  min_acr: "phr"                        # phishing-resistant step-up required to vote
  max_auth_age: PT10M
quorum: 2
separation_of_duties:
  exclude: [requester_principal, delegating_principal, agent_owner]
  distinct_by: person
expiry: PT4H
escalation:
  after: PT1H
  to: { group: "finance-managers", quorum: 1 }
on_expiry: reject                       # "cancel, not block"
veto: any_reject
notify: [console, email, slack]
```

**Validation at activation:**
- the eligible pool must contain at least `quorum` people who are not excluded by separation of duties for typical requesters;
- an impossible rule fails activation.

A solo tenant cannot auto-approve: the request blocks rather than approving itself [R].

## 8.3 Flow

```mermaid
sequenceDiagram
  autonumber
  participant PEP
  participant P as Prudent api
  participant W as worker
  participant N as Channels (email/Slack/console)
  participant AP as Approver
  participant IDP as Tenant IdP
  PEP->>P: decide(...)
  P-->>PEP: require_approval (approval_request_id, status handle)
  P->>P: tx: insert approval_request(pending, digest, rule, expires_at) + evidence approval.requested
  W->>N: notify eligible approvers (outbox → worker)
  AP->>P: open request (console)
  P->>IDP: step-up (OIDC acr_values / max_age, RFC 9470 semantics)
  IDP-->>P: id_token (acr, auth_time)
  AP->>P: vote approve (signs digest via WebAuthn assertion over challenge = digest)
  P->>P: tx: insert vote (unique request+person), check SoD, quorum → approved + evidence approval.vote, approval.approved
  P-->>PEP: webhook approval.approved (Standard Webhooks) / status handle shows approved
  PEP->>P: decide(..., approval_request_id)
  P->>P: re-evaluate under current state; approval satisfies the tier-2 rule only if digest matches and request is approved and unconsumed
  P-->>PEP: permit + decision token; tx marks approval consumed
```

**Exactly-once:**
- votes are unique per `(request_id, person_principal_id)`, enforced by an index rather than a pre-count, because two browser tabs defeat a pre-count [R];
- the `pending → approved` transition is a conditional `UPDATE … WHERE state='pending'`;
- consumption is a conditional `UPDATE … WHERE state='approved'` in the same transaction that issues the token.

## 8.4 Expiry, escalation, cancellation

- **Timers:** `escalate_at` and `expires_at` columns. A BullMQ delayed job (`jobId = approval:{id}:{kind}:{version}`) wakes the worker. A **sweeper** runs every 60 seconds with `FOR UPDATE SKIP LOCKED` to catch anything Redis lost. Postgres is the authority (ADR-007).
- **Cancellation triggers:**
  - the requester cancels;
  - the delegation is revoked or suspended;
  - the agent is suspended;
  - the tenant is suspended;
  - a newer policy version forbids the action outright.

  The last trigger is checked on activation for pending requests. A later tightening supersedes pending loosenings [R].
- **Rejection:** any eligible reject vetoes. The requester may withdraw their own request, but that counts as a cancel, not a rejection.

## 8.5 Step-up authentication

There are two distinct cases:
- **Step-up of the acting principal** (`require_step_up`). The *principal* re-authenticates: an RFC 9470 challenge in session, or **CIBA** out of band with a `binding_message` summarising the action. The principal confirms it themselves; no third party approves.
- **Step-up of an approver**, required to cast a vote: a phishing-resistant method (`min_acr`) within `max_auth_age`. TOTP or passkey, never an email OTP: email is the recovery channel, and letting it also authorise money makes one mailbox sufficient for both [R].

## 8.6 Approval evidence

Each approval writes chain events:
- `approval.requested`: digest, rule, eligible pool hash, expiry;
- `approval.notified`: channels;
- `approval.vote`: person, `acr`, `auth_time`, WebAuthn assertion digest, verdict;
- `approval.escalated`;
- one of `approval.approved`, `approval.rejected`, `approval.expired`, `approval.cancelled`;
- `approval.consumed`, with the new decision id.

From these an auditor can prove *who*, *with what authentication strength*, approved *exactly which* action, *when*, and that it was then executed.

## 8.7 Guarding against approval fatigue and automation bias

These controls address OWASP ASI09 and EU AI Act Art. 14 awareness of automation bias [V/R]:
- risk-tiered routing, so most actions never reach a human;
- a per-approver rate limit with batching disabled for high-risk actions;
- the median time-to-approve and the approve rate per approver as metrics; a 100% approve rate in under 5 seconds triggers a review alert;
- mandatory friction for high-value actions: the approver must type the last four digits of the amount, or the payee name;
- a kill switch (`agent.suspend`) available from the approval screen.
