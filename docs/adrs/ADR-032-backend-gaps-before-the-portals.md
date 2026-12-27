# ADR-032: Before the portals — people leave, history is readable, queues span the book, alerts come from more than reports, and evidence can live in a bucket

**Status:** Accepted — built in S1/session-16; merged to develop (PR #11); portal screens (membership suspend, reactivate, end) S1/session-30; running in the assessment demo, not in production; gap 1 resolved by ADR-033; gaps 3 and 5 decided by ADR-035
**Date:** 2026-12-25 · **Session:** S1/session-16
**Supersedes / amends:**

- amends ADR-027 ("Raised open, only by a published report"; "Alerts are raised by publishing a
  report, never by a request"). A published report is now one of four sources. The shortfall rule
  itself, its threshold and its clearing by a published report are unchanged.
- amends ADR-026 (§Deployment constraint, "evidence lives on one machine's disk"). Evidence may
  instead live in a private S3-compatible bucket; the disk remains the default.
- amends ADR-023 by adding a lifecycle to memberships (suspend, reactivate, end, change role).
- amends ADR-010 by narrowing who may READ the audit trail. Writing and the hash chain are
  unchanged.

## Context

After session 15 the backend covered the brief's workflow end to end. A review of what the three
portals will need turned up gaps that are backend work, not screens:

1. **People cannot leave.** A membership, once created, could not be suspended, ended or have its
   role changed. A departed analyst kept access until someone edited the database.
2. **History is unreadable.** Every change is in the audit trail (ADR-010), but nothing served it:
   no transaction history for the parties, and no audit view for Prudent.
3. **Alerts come only from reports.** The brief's monitoring covers price moves and missed
   obligations, and an analyst who sees a problem on a site visit had no way to record it as a
   risk.
4. **Queues are per transaction.** "What awaits my verification" and "which actions are late"
   could only be answered by visiting each transaction.
5. **Evidence on one disk** ties the API to one machine (ADR-026). The owner asked for a free
   Cloudflare R2 bucket.

Deferred to the portal work, by agreement: notifications and the dashboard summary.

## Decision

### 1. Memberships have a lifecycle, guarded by the database

- `POST /v1/memberships/:id/suspend|reactivate|end` with `{reason}`, and
  `PATCH /v1/memberships/:id` with `{role, reason}`, for `prudent_admin` only.
- Allowed transitions: active → suspended → active; active or suspended → ended. **Ended is
  final.** To pause someone's access, suspend them. A person whose membership has ended cannot be
  invited back under the same email: their login and user record remain (records name them), and
  a person has one membership. Re-joining is not built (below).
- The role must belong to the organization's type. Nobody changes their own membership.
- Ending sets `effective_to`; nothing else may move it. Who changed the status, when and why are
  recorded on the row, and every change is in the audit trail.
- Losing access (suspend, end) **revokes the person's sessions** in the same transaction.
- **The last active Prudent administrator cannot be suspended, ended or demoted.** The trigger
  locks the tenant's administrators in id order (`FOR UPDATE`) before counting, so two writers
  demoting each other at once cannot both succeed.
- The handler takes a per-tenant lock on membership changes **before** any row lock. Without it,
  two administrators demoting each other each lock their target row and then wait in the trigger
  for the other's — a deadlock, answered 500 (found in review). With it, one wins and the other is
  refused with `membership_last_admin`, or `forbidden` if it is no longer an administrator.
- Enforced by `prudent_guard_membership` (BEFORE UPDATE) for any writer, owner included, and by the
  aggregate for the error codes `membership_ended`, `membership_status_unchanged`,
  `membership_self_change` and `membership_last_admin`.

### 2. Activity history and the audit view

- `GET /v1/transactions/:id/activity` for anyone who can see the transaction: its events, with
  the actor's name. Internal ids (`byUserId`, `transactionId`) are stripped from the details.
- `GET /v1/audit` (seq cursor, type filter) and `GET /v1/audit/verify` for `prudent_admin`. The
  verify route re-walks the tenant's hash chain and reports the first broken link.
- **Who reads which entries is decided by RLS, not only by the handlers.** The tenant-wide policy
  on `audit_events` is split into `audit_append` (insert, tenant) and `audit_read`:
  - Prudent, and tenant-only contexts such as the verifier, read every entry in the tenant.
  - An investor or investee reads only the party activity types (`PARTY_ACTIVITY_TYPES`, 18) and
    only for a transaction that its own transaction policy lets it see.
- Index `audit_events_transaction` on `(tenant_id, payload->>'transactionId', seq)`.

### 3. Book-wide work queues

- `GET /v1/reports?status=&transactionId=`, across every transaction the caller can see.
- `GET /v1/recommendations?status=&overdue=&responsibleParty=&transactionId=`.
- "Overdue" is one SQL expression shared by the filter and the column, so the two cannot
  disagree. A filter narrows what the caller sees; it never widens it.

### 4. Alerts from four sources

| Rule                    | Raised by                                              | Cleared by                                   | Severity                                                                                          |
| ----------------------- | ------------------------------------------------------ | -------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| `procurement_shortfall` | a published report (ADR-027, unchanged)                | a published report back within the threshold | unchanged                                                                                         |
| `adverse_price`         | the scheduled rules                                    | the scheduled rules, when back within        | high from twice the threshold, or once the price is below the procurement price; medium otherwise |
| `milestone_overdue`     | the scheduled rules, one per milestone                 | met, cancelled, or the date revised forward  | high for a repayment; medium otherwise                                                            |
| `manual`                | a Prudent operator, `POST /v1/transactions/:id/alerts` | never: a person resolves it                  | the operator's choice                                                                             |

- **adverse_price** fires when the current market price is below the projected sale price by
  **more than** the transaction's deviation threshold. It uses the same threshold, and the same
  strict "more than", as the shortfall, and decides on exact kobo. The price is the one the market
  screen shows (ADR-028), from the same valuation code.
- **A price that cannot judge touches nothing.** A simulated, stale or missing price never raises
  an alert and never clears one. An alert raised on a real price stays as it is until a real,
  current price says otherwise.
- **milestone_overdue** uses the milestone's computed status (ADR-030): past its due date and not
  met.
- A scheduled alert **follows its condition**. Breached again with a new reading: the reading
  and severity update, recorded as `alert.observed`. Breached while cleared: `alert.reopened`.
  Back within: `alert.cleared`, which then awaits a person, as a shortfall does. An unchanged
  reading records nothing. A cleared alert keeps the reading that breached — a milestone moved
  forward still shows the date it was overdue against — and the clearing reading goes to the
  audit trail. Days overdue are computed when read, up to the day the alert cleared or was
  resolved, so the stored reading does not change every day and a closed alert stops counting.
- A resolved alert never changes; a new breach raises a new alert.
- Only **active** transactions are evaluated. An alert on a transaction that has closed stays
  until a person resolves it, and a manual alert on a closed transaction is refused
  (`transaction_closed`, 409).
- **The evaluator runs in the API process.** `AlertSweepService` runs every
  `ALERT_SWEEP_INTERVAL_SECONDS` (default 900; 0 turns it off), four tenants at a time, as each
  tenant's Prudent organization. It logs one line per pass, and waits for a pass in progress
  before the database disconnects at shutdown.
  `POST /v1/alerts/evaluate` (`prudent_admin`) runs it at once for the caller's tenant.
- **Each transaction is evaluated in its own short database transaction**, which takes the
  advisory lock report publication takes, so a scheduled run and a publication never evaluate the
  same transaction at once. One transaction that fails does not roll back the rest of its tenant.
- **The evaluator never waits long for a lock** (`lock_timeout` 250 ms, under PostgreSQL's 1 s
  deadlock check). A publication holds the tenant's audit chain head and then asks for the
  transaction's alert lock; an evaluation that held that lock and waited for the chain head would
  complete a deadlock (found in review). Instead the evaluation gives up first, the request
  proceeds, and the transaction is counted `skipped` and picked up on the next run.
- `GET /v1/alerts` gains `?rule=`. The alert carries `title`, `detail`, `raisedBy`, `market` and
  `milestone`. `latest` and `cleared.report` are null where no report is involved. No portal
  reads alerts yet, so nothing else changed.

**The database holds each rule to one origin.**

- `risk_alerts_origin` (a NULL-safe CHECK):
  - a shortfall carries its report and threshold and nothing else;
  - a price alert carries a threshold, a title and a reading;
  - a milestone alert carries its milestone, a title and a reading;
  - a manual alert carries a person, a title and a detail.
- `risk_alerts_one_unresolved` is now unique per transaction, rule and milestone, excluding
  manual alerts, which may be many.
- `prudent_guard_risk_alert`:
  - a milestone alert names a milestone of its own transaction;
  - identity and origin never change;
  - only a scheduled rule's reading changes;
  - a manual alert is never cleared.
- Raising remains Prudent-only through the record-access policy (ADR-023).

### 5. Evidence in a private S3-compatible bucket

- `EVIDENCE_STORAGE=s3` stores evidence in a bucket through `S3EvidenceStorage`, with
  `S3_ENDPOINT`, `S3_BUCKET`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`, `S3_REGION`
  (default `auto`) and `S3_FORCE_PATH_STYLE`. All four of the first are required when it is set.
- The default stays `disk`.
- Deployed, the bucket is Cloudflare R2: private by default, free egress, and an endpoint of
  `https://<account id>.r2.cloudflarestorage.com`.
- The guarantees of ADR-026 hold unchanged:
  - objects are keyed `<tenant>/<aa>/<sha256>`;
  - written with `If-None-Match: *` and Content-MD5;
  - re-hashed on every read, and a mismatch is refused (500), never served.
- A re-upload of the same bytes over a damaged object repairs it: on 412 the existing object is
  read back, and overwritten only if it does not hash to its key.
- Local and CI runs use `adobe/s3mock`, pinned by digest, in `docker-compose.yml`.

## Alternatives

- **Run the scheduled rules in the worker.** The worker already runs on a schedule. Rejected: its
  database role (`prudent_worker`) may not write alerts or the audit trail, and widening it to
  do so would give the process that talks to the internet the power to raise alerts.
- **Evaluate on read** (compute price and milestone alerts when listed, store nothing). Rejected:
  an alert has a lifecycle (acknowledged, resolved, with a reason) that must be stored, and the
  audit trail would never see one.
- **A separate table per alert source.** Rejected: queues, recommendations and the activity
  history all read one alert, and the per-rule CHECK keeps one table honest.
- **Clear a manual alert from the rules.** Rejected: no rule knows what the analyst saw, so only a
  person can say it is over.
- **Filter the audit trail only in the handlers.** Rejected: the record-level policies (ADR-023)
  are where every other read is enforced, and a handler-only filter is one missed `WHERE` from a
  leak.
- **Delete memberships instead of ending them.** Rejected: the audit trail and every record names
  the person, and the brief's traceability needs who they were when they acted.

## Consequences

- **The schedule runs in every API instance.** Two instances evaluate the same tenants. The
  per-transaction lock and the one-unresolved index make the second a no-op, not a duplicate, but
  the work is done twice. A single scheduler is the fix if instances multiply.
- **A pass covers every tenant.** About 7 seconds for the 1,432 tenants of a local test database,
  four at a time, measured before evaluation was split per transaction. Production has few
  tenants.
- **A busy transaction waits a run.** Under steady write load on one transaction, its scheduled
  alerts can lag by one or more intervals; the `skipped` count says so.
- **"Today" is the UTC date** everywhere, matching the milestones and the market freshness. Lagos is
  UTC+1, so a due date becomes overdue at 01:00 Lagos time.
- **The rules trust the valuation.** A wrong FX rate or a mislabelled series raises or clears
  wrongly. The reading shows the series and period, so a person can check it.
- A Prudent operator can raise a manual alert, but only an administrator can run the rules on
  demand.
- R2 has no African location (jurisdictions: EU, US, FedRAMP). Evidence data residency is a
  deployment decision for the owner.

**Deliberately not built:**

- notifications on a new alert (since built: alert emails, ADR-041);
- the dashboard summary;
- a route to close a transaction (since built: ADR-033);
- evidence migration from disk to a bucket (a deployment starts on one or the other);
- **re-joining after an ended membership** under the same email. It needs a membership history per
  person (today one, by a unique key) and an invitation that attaches to an existing login. Until
  then, suspend rather than end anyone who may return; an ended person needs a new email.

## Remaining backend gaps (recorded 2026-12-25, after PR #11)

Checked against every requirement in [the assessment brief](../product/ark-assessment.md) and the
routes the API serves. Everything in §3, §4 and §6 has a working, tested route except the items
below. In order of importance:

1. **Resolved by [ADR-033](ADR-033-transaction-closure-and-historical-access.md) (S1/session-17).**
   **A transaction cannot be closed, and investor access cannot be ended when its obligation
   ends.** `transactions.status` is `active` or `closed`, and the rules around closing are already
   enforced: an access grant cannot be ended while principal is outstanding (ADR-023), the
   scheduled rules skip closed transactions, and a manual alert on one is refused
   (`transaction_closed`). But no route sets `closed`, and none ends a grant: only a direct
   database write does. The brief says an investee cannot revoke access "while the relevant
   contractual obligations remain in effect", which implies access ends after them. **To build
   (about half a session, next):** `POST /v1/transactions/:id/close` for `prudent_admin`, refused
   while outstanding principal is above zero, with a reason; it ends the transaction's grants in the
   same database transaction (the grant guard already allows ending once nothing is outstanding),
   records `transaction.closed` and the grant endings in the audit trail, and leaves every record
   readable to the parties that held access. E2E as a scenario: repay in full → close → the
   investor still reads history but the transaction is closed; close with principal outstanding →
   409; manual alert after close → 409; the alert rules leave it alone.
2. **Alerts are not pushed to anyone.** Both parties read alerts and recommendations through
   `GET /v1/alerts` and `GET /v1/recommendations`, which meets "receive risk alerts" if the portals
   show them. Email needs a mail provider account; an in-app unread count does not. Deferred to the
   portal work. _Resolved by ADR-041: alert emails, opt-in per person._
3. **No single dashboard summary endpoint.** The portals can compose one from
   `GET /v1/portfolio/exposure`, alerts, milestones and `GET /v1/market/exposure`. Deferred to the
   portal work.
4. **Re-joining after an ended membership** (above, under "Deliberately not built").
5. **The alert schedule runs in every API instance** (Consequences). Harmless with one instance,
   which is what will be deployed.

## Verification

- **Unit:**
  - `membership.aggregate.spec.ts` (5);
  - `scheduled-rules.spec.ts` (7: strict threshold on exact kobo, twice the threshold, below the
    procurement price, simulated/stale/missing never judged, derived accepted, repayment high, and
    clearing on met, cancelled or moved);
  - `risk-alert.aggregate.spec.ts` (+6: manual origin and blank refusals, follow is silent when
    unchanged, observes, clears, reopens, keeps an acknowledgement; a manual alert and a shortfall
    are never re-evaluated);
  - `s3-evidence-storage.spec.ts` (keys) and `config.spec.ts` (S3 settings required together).
- **Integration (real database, runtime role):**
  - `memberships.int.spec.ts` (7, including mutual demotion — run one after the other, so it
    proves the count, not the race; the race is the e2e below);
  - `audit-read.int.spec.ts` (3);
  - `alerts-recommendations.int.spec.ts` (+5: one origin per rule, NULL-safe; manual alerts
    unlimited and one unresolved per rule and milestone; a milestone of the alert's own
    transaction; clearing without a report, a manual alert never cleared, origin immutable;
    raised only by Prudent).
- **E2E:**
  - `evidence-bucket.e2e.spec.ts` (bucket round trip, tamper refused, repair) — against s3mock in
    every run, and once against Cloudflare R2 (2026-12-25) by setting `S3_TEST_*`;
  - `memberships.e2e.spec.ts` (5: suspend and reactivate with sessions revoked, role change,
    end — and a re-invitation refused, pinning what is not built — admin-only and audited, and
    two administrators demoting each other at once, five rounds, never a 500 and exactly one
    administrator left);
  - `work-queues.e2e.spec.ts` (2);
  - `activity.e2e.spec.ts` (5);
  - `alert-rules.e2e.spec.ts` (13). It covers:
    - a manual alert raised, read by both parties and not by the other investor, refused to
      others and when blank, never cleared by the rules;
    - a milestone alert raised once, cleared by a date revised forward and reopened by one brought
      back, cleared by cancellation, high for a repayment;
    - a simulated price never alerting;
    - a real price raising high and clearing when the threshold widens;
    - a closed transaction left alone;
    - evaluation refused to non-administrators;
    - an evaluation skipping, within 5 s, a transaction whose alert lock another connection holds,
      and evaluating it once released;
    - the schedule raising an alert in a second tenant with no request at all.
  - Each is asserted on the alert rows and the audit trail.
  - The price scenario reads the market first. If the recorded IMF price has aged past its
    cadence, it asserts that the rule says "unjudged" and raises nothing, instead of raising.
- **Unit, review fixes:** `alert-read.spec.ts` (3: days overdue stop when the alert closes, never
  negative), a cleared alert keeping its breaching reading, and `activity.spec.ts` (an audit cursor
  beyond bigint refused).
- **Proven by injection — 33 caught**, each watched fail on its own test and restored:
  - S3 storage 3 (hash check, damaged-copy repair, key validation);
  - membership database rules 5 and handler rules 3 (session revocation, self-change, the
    per-tenant lock — the last reproduced the deadlock 500);
  - queues 2; activity 2 (the read policy, details stripping);
  - scheduled rules 5 and alert aggregate 5 (including keeping the breaching reading);
  - alert handlers and sweep 5 (closed transactions skipped, manual refused on closed,
    per-milestone lookup, the schedule starting, the lock timeout);
  - read model 1 (days overdue stop) and contract 1 (cursor bound);
  - the NULL-safe origin CHECK, caught by its own test before the fix.
- **Not proven by injection:** the per-milestone uniqueness index — the weaker index could not be
  built over the local database's rows, so the injection did not apply; the test asserts both
  directions. Handler-level role checks (`requirePrudentAdmin` on memberships — injected, survived,
  because `@RequireRoles` refuses first — and the operator and administrator checks on the alert
  routes, not injected) are defence in depth behind the route guard. The text cast in session
  revocation and the shutdown ordering have no test.

## Sources

- Cloudflare R2 documentation, read: pricing (free tier 10 GB-month, 1M Class A and 10M Class B
  operations a month, no egress fees; storage at $0.0185/GB from 2027-01-01 for new
  subscriptions), the S3-compatible endpoint and `auto` region, jurisdictions (EU, US, FedRAMP),
  and tokens scoped to "Object Read & Write" on one bucket. Verified against R2 itself on 2026-12-25: `evidence-bucket.e2e.spec.ts` run with the
  `S3_TEST_*` settings against a real R2 bucket (virtual-hosted style, `auto` region) passed —
  the conditional write (`If-None-Match: *`), Content-MD5, the stored key, the read-back and the
  refusal of a copy changed inside the bucket. The test deletes what it wrote.
- The price rule reuses ADR-027's threshold semantics rather than a market convention; no separate
  source was researched for it.
- PostgreSQL documentation: CHECK constraints are satisfied by NULL — the reason
  `risk_alerts_origin` is written NULL-safe (a first version was not; the integration test caught
  it and migration `20270102110100_alert_origin_not_null` corrects it).
