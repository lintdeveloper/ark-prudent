# ADR-027: Risk alerts are raised by published reports, followed report by report, and resolved only by a person; recommendations name who acts and by when

**Status:** Accepted — built in S1/session-11 and merged to develop (PR #6); portal screens S1/session-27; running in the assessment demo, not in production; amended by ADR-032; amended by ADR-041 (alert emails)
**Amended by ADR-041:** "Notifications (email) when an alert is raised" (§Deferred by design) is
built: opted-in people whose organization can read the alert get one email when it is raised. The
other notifications listed there (escalation, reminders) remain deferred.
**Amended by ADR-032:** a published report is one of four alert sources: the scheduled price and milestone rules and Prudent's manual alerts are the others; the "raised only by a published report" rows below hold for `procurement_shortfall` only.
**Date:** 2026-12-25 · **Session:** S1/session-11
**Supersedes / amends:** — Builds on ADR-023 (record-level access), ADR-025 (aggregates whose
events are the audit entries) and ADR-026 (published reports are immutable and reviewed by a second
person).

## Context

- The assessment's section 5 rule: when verified procurement deviates from expected by more than the
  transaction's threshold, raise a risk alert. Acceptance check **A2** is Alpha's report: 80 t
  verified against 100 t expected is a 20% shortfall against a 10% threshold. **A10**: recommendations
  are visible to both the investor and the investee. **A3**: a draft changes no investor-visible metric.
- Research for this session (notes kept with the session; [P] primary text read, [S] secondary,
  [I] our inference):
  - **EBA/GL/2020/06 ¶270, ¶272–277** [P]: early-warning indicators have defined trigger levels and
    escalation with assigned responsibilities; on a trigger, assess severity, propose actions, and
    **document the decision** (¶276); interact with the borrower (¶273, ¶277).
  - **ECB NPL guidance §3.6.2–3.6.3** [P]: automated alerts with a clear workflow, owners and
    timelines; "actions taken should be clearly tracked … so that quality assurance processes can
    follow up"; units discuss solutions with the counterparty.
  - **CBN Prudential Guidelines 2010 §12.1, 2019 draft §6.01** [P]: an exposure is not upgraded on
    one good observation; cure must be sustained.
  - **PagerDuty de-duplication** [P]: events with the same key apply to the open alert; **once
    resolved, a further event creates a new alert**; acknowledging means taking ownership.
  - **IIA Global Internal Audit Standards 14.4, 15.1, 15.2** [P]: a recommendation names who is
    responsible and the planned date; management may state its position; the monitor confirms
    implementation and tracks status, including past-due items.
  - No public source describes how Nigerian commodity financiers (AFC, Afreximbank, NIRSAL, AFEX)
    design these workflows; that is the honest position [S].

## Decision

### Alerts

1. **Raised only by publishing.** `MonitoringService.publish` calls `AlertsService.evaluatePublishedReport`
   in the **same database transaction**, so a published report and its alert never disagree, and a
   draft never reaches an alert (A3). A report without a verified volume says nothing about
   procurement and is ignored.
2. **The rule, in exact arithmetic.** Volumes are compared in thousandths as integers:
   `shortfall × 10 000 > threshold_bps × expected`. "Exceeds" is strict, so exactly 10% against 10%
   raises nothing. A delivery at or above plan is no shortfall.
3. **Severity** (our assumption, agreed by the owner): **medium** above the threshold, **high** at
   twice the threshold or 10 percentage points beyond it, whichever is larger (both agreed by the
   owner). Alpha's 20% against 10% is high on either line. The threshold used is stored on the
   alert and on each observation, so changing a transaction later does not rewrite history.
4. **One unresolved alert per transaction and rule** (the dedup key), enforced by a partial unique
   index. Each later published report on the transaction is appended as an **observation** (the
   report, expected and verified volumes, deviation, threshold, severity); nothing is overwritten.
5. **Lifecycle:** `open → acknowledged` (Prudent staff take ownership, optional note);
   back within threshold → **`cleared`, awaiting Prudent's review** (automatic, names the clearing
   report); a breach while cleared → `open` again; **`resolved` only by a person, with a required
   reason** (EBA ¶276; CBN does not cure on one observation). A resolved alert never changes or
   reopens: a later breach raises a **new** alert (PagerDuty).
6. **Visibility:** Prudent sees every alert; the investor and the investee see the alerts on their
   own transactions (EBA ¶273, ECB §3.6.3); nobody else (A4, A5). Only Prudent staff acknowledge and
   resolve.

6a. **Only the current position is evaluated.** A transaction's current verified position is the
published report for the **latest period** (then the latest publication). An amendment of an
older period corrects that report's history but neither clears nor raises an alert, and does not
move the verified figure; the alert rule and the verified metrics share one ordering
(`CURRENT_VERIFIED_ORDER`) so they cannot disagree. (Review fix.)
6b. **Why the 10-point margin.** Doubling alone means nothing at a small threshold: at 0, twice the
threshold is 0 and every shortfall would be high; at 5%, a 10% shortfall would be. The margin keeps
"high" meaning a material breach. No source sets this number; it is our assumption, chosen by the
owner after review, and it changes nothing at thresholds of 10% or more.

### Recommendations

7. Recorded by a Prudent operator on a transaction, optionally linked to an alert on the same
   transaction, with a title, the action, a priority, the **responsible party** (investee, investor or
   Prudent) and a **due date, required when the investee is responsible** (GIAS 15.1).
8. The **investee may respond once** while it is open (GIAS 14.4); the response sets no status.
9. **Only Prudent closes** it: `done` with a note confirming the action, or `withdrawn` with a reason
   (GIAS 15.2). Its content never changes; a correction is a withdrawal and a new recommendation.
10. **Overdue** is computed when read (open and past its due date, in Lagos time), never stored.
11. Visible to Prudent and both parties to the transaction (A10), nobody else.

### Verified metrics

12. `GET /v1/transactions/:id` gains `verified`: the latest **published** report's verified volume,
    the expected volume, the shortfall in basis points and the report it came from; `null` until one
    is published. Drafts never move it (A3).

### Where each rule is enforced

| Rule                                                                                   | Service / aggregate                               | Database                                                                  |
| -------------------------------------------------------------------------------------- | ------------------------------------------------- | ------------------------------------------------------------------------- |
| Raised open, only by a published report                                                | `RiskAlert.raise`, publish hook                   | `prudent_guard_risk_alert` (insert)                                       |
| One unresolved alert per transaction and rule                                          | per-transaction advisory lock, then find-or-raise | `risk_alerts_one_unresolved` partial unique index                         |
| Allowed transitions; resolved never changes; identity immutable                        | `RiskAlert`                                       | `prudent_guard_risk_alert` (update)                                       |
| Cleared only by a published report                                                     | `RiskAlert.observe`                               | trigger                                                                   |
| Observations append-only, only for unresolved alerts and published reports             | repository                                        | `prudent_guard_alert_observation`; no UPDATE grant; no delete or truncate |
| Who sees what                                                                          | `visibleTransactions` in every read               | row-level security on all three tables                                    |
| Only Prudent raises, acknowledges, resolves                                            | `requirePrudentStaff`                             | RLS `WITH CHECK`                                                          |
| Recommendations: Prudent records and closes; investee responds once; content immutable | `Recommendation`, role checks                     | `prudent_guard_recommendation`, RLS `WITH CHECK`                          |
| Field consistency (who/when/why travel together)                                       | aggregates                                        | `CHECK` constraints                                                       |

## Consequences

- A2 and A10 are met through the API and proven end to end (`tests/e2e/src/alerts.e2e.spec.ts`):
  80 t raises a high alert seen by Investor A and Alpha and not by Investor B or Horizon; 85 t keeps
  the same alert at medium with both readings; a report with no volume changes nothing; 95 t clears
  it; 96 t keeps it cleared; Prudent resolves it with a reason; 75 t raises a new alert; an amendment of an
  older period on Meridian moves neither the alert nor the verified figure; two simultaneous publications raise
  one alert.
- Every alert and recommendation change is an audit entry (`alert.*`, `recommendation.*`).
- **Concurrency:** publishes in a tenant are already serialised by the audit chain's row lock, so
  the advisory lock cannot be isolated by a test today; it states the rule locally in case the audit
  path changes. The partial unique index is the arbiter either way (proven by the integration suite
  and by a rolled-back probe with the index dropped).

## Deferred by design

- An investee "marked implemented" state before Prudent confirms (GIAS 15.2), and investor risk
  acceptance (GIAS 11.5).
- Escalation of unacknowledged alerts, reminders and timers (low volume; SRE and PagerDuty treat these
  as optional).
- Other rules: an overdue monitoring visit, price or collateral cover (EBA ¶274(k)), late
  certificates. `rule` is a key so they slot in.
- A warning tier ("approaching the threshold") and a watch-list flag, which is the investor's own
  decision.
- ~~Notifications (email) when an alert is raised~~ built by ADR-041 (opt-in, raise only); the
  screens for all of this (portal work).
- Return-to-draft on a submitted report does not touch alerts, because only publication does.
