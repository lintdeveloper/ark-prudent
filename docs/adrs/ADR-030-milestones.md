# ADR-030: Milestones are agreed targets, met only by verified facts

**Status:** Accepted — built in S1/session-14 and merged to develop (PR #9); met-by-data not cancellable and portal screens S1/session-28; running in the assessment demo, not in production; amended by ADR-031
**Amended by:** [ADR-031](ADR-031-organizations-and-transaction-amendments.md): a transaction's term can no longer move
under an open milestone, so the "left out of term by a later change" case in §Consequences no longer arises.
**Date:** 2026-12-25 · **Session:** S1/session-14
**Supersedes / amends:** none. Builds on ADR-026 (only a published report is verified), ADR-027
(verified metrics use the current published report) and ADR-023 (record-level access).

## Context

- The assessment asks for milestones in four places. §3 says Prudent should "record … timelines
  and expected milestones". The investor should "monitor individual transactions and progress
  against agreed milestones". The investee should "monitor operational and financial performance
  against agreed investment milestones". §6 step 2 has Prudent set "the expected commercial
  activities, financial obligations and milestones".
- Two of those are already measured. Procurement volume is verified by published reports
  (ADR-026). Repayments are recorded in the principal ledger. What is missing is the **agreed
  target and date** to measure them against, and a place for commitments that no figure measures,
  such as "offtake contract signed".
- Assumption A3 applies here too: unverified information must not change what the investor sees. A
  milestone must never be met because of a draft report or a claim.

## Options

| Option                                                                          | Verdict                                                                                                                                    |
| ------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| Free-text milestones that Prudent ticks off by hand                             | Rejected: a hand-ticked "100 t procured" can disagree with the verified 80 t, and the investor cannot tell which to believe                |
| Store a status and update it when a report is published or a repayment recorded | Rejected: a second copy of the truth. A revised report, or a later repayment, would need every milestone rewritten in the same transaction |
| **Typed milestones, with status computed on read from verified facts**          | **Chosen**: one source of truth for each figure; a milestone cannot disagree with the report or the ledger it reads                        |

## Decision

1. **Three kinds, each with its own target.**
   - `procurement`: a target volume, in the transaction's unit. It is met by the **current verified
     volume**. That is the same figure the verified metrics use (ADR-027): the latest published report
     by period end, then publication time.
   - `repayment`: a cumulative principal target in kobo. It is met on the `receivedOn` date of the
     repayment that **first takes the total to or past the target**.
   - `activity`: no target. Prudent confirms it by citing a **published report on the same
     transaction**. A draft, submitted or superseded report is refused.
2. **Status is computed on read**, as `upcoming`, `overdue`, `achieved` or `cancelled`, together
   with `daysToDue`, `progress.actual`, `progressBps` (capped at 100%), `achievedOn`, `late`, and
   the `basis` (the report or the repayment the figure rests on). Only `open`, `achieved` and
   `cancelled` are stored. A procurement or repayment milestone is never stored as achieved.
   Decimals are compared exactly in thousandths, with no floating point.
3. **Lifecycle.** A milestone is set open. While open it can be revised (title, description, due
   date, target), and each revision requires a reason. The audit entry records every changed field
   with its old and new values. Achieved and cancelled are final. Nothing is deleted.
   **A milestone met by its data cannot be cancelled (S1/session-28).** A procurement or
   repayment milestone is never stored as achieved, so the aggregate's own check saw a met one as
   open and let it be cancelled, turning a target the investee met into "cancelled". Cancel now reads
   the computed status after the row lock and refuses an achieved one `milestone_met` (meta
   `status: achieved`). It is deliberately **not** final: progress is read from the current verified
   report, so a later correction can un-meet it, and it stays **revisable** with a reason, each
   revision audited old and new. That is how a mistyped target is corrected after a report met it,
   and how its due date is moved so a term amendment can pass (it is still open in storage, so
   ADR-031's term checks count it). A first cut of this session also refused revision; review found
   both consequences and it was narrowed before merge. The database trigger does not repeat the rule,
   since it would have to recompute progress.
4. **Its term is the transaction's term.** The due date must fall between the transaction's start
   and maturity. A repayment target cannot exceed the capital deployed.
5. **Access.** Prudent, the transaction's investor and its investee all read its milestones. A
   record the caller may not see is a 404. Only `prudent_admin` and `prudent_analyst` write. A
   verifier reviews reports and does not set commitments.
6. **The database enforces it for any writer**, as with reports and alerts:
   - CHECKs for the kind, the status, a target that fits its kind (non-null), and the fields that
     go with achieved and cancelled;
   - the `prudent_guard_milestone()` trigger: inserted open; identity and kind never change; a
     non-open milestone never changes; achieved only from a published report on the same
     transaction; due within the term; never above the capital;
   - no delete and no truncate;
   - RLS: read via the transactions policy, write by Prudent only.

### Routes

| Method and path                        | Roles                              | Responses                                                                                                                   |
| -------------------------------------- | ---------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| `POST /v1/transactions/:id/milestones` | `prudent_admin`, `prudent_analyst` | 201 `Milestone` · 400 · 403 · 404                                                                                           |
| `GET /v1/transactions/:id/milestones`  | all five roles                     | 200 `Milestone[]` (by due date, paged) · 400 · 404                                                                          |
| `GET /v1/milestones?status=&kind=`     | all five roles                     | 200 `Milestone[]` across every visible transaction, paged                                                                   |
| `GET /v1/milestones/:id`               | all five roles                     | 200 `Milestone` · 404                                                                                                       |
| `PATCH /v1/milestones/:id`             | `prudent_admin`, `prudent_analyst` | 200 · 400 · 403 · 404 · 409 `milestone_not_open` · 422 `milestone_target_not_applicable`                                    |
| `POST /v1/milestones/:id/achieve`      | `prudent_admin`, `prudent_analyst` | 200 · 400 (report not published or not on this transaction) · 403 · 404 · 409 `milestone_not_open`, `milestone_met_by_data` |
| `POST /v1/milestones/:id/cancel`       | `prudent_admin`, `prudent_analyst` | 200 · 400 · 403 · 404 · 409 `milestone_not_open`, `milestone_met`                                                           |

Audit events: `milestone.set`, `milestone.revised`, `milestone.achieved`, `milestone.cancelled`.

## Consequences

- An investor and an investee see the **same** progress figure for the same milestone, and it
  always agrees with the verified metrics and the repayment ledger. There is no copy to drift.
- A later published report can move a procurement milestone **backwards**, for example when a
  recount finds less stock. This is intended: the milestone reports the current verified position,
  not the best one seen so far. Repayments only accumulate, so a met repayment milestone stays met.
- "Overdue" depends on the server's UTC date. A milestone becomes overdue the day after its due
  date, without any write.
- **Deferred by design:**
  - An automatic risk alert when a milestone becomes overdue. Alerts are raised by publishing a
    report (ADR-027). Raising one on a date would need a scheduled job in the worker, so for now an
    overdue milestone is a computed status. Portfolio lists can filter on it
    (`GET /v1/milestones?status=overdue`).
  - Milestone screens in the portals.
- **A migration fix made in-session.** As first written, the shape constraint (`target_volume > 0`)
  evaluated to NULL when the volume was missing, and a NULL CHECK passes. The integration suite
  caught it. `20261231100000_milestone_targets_not_null` adds the `IS NOT NULL` terms. It runs as
  one transaction: Prisma does not wrap a Postgres migration in one, and the first local run
  committed the DROP before the ADD failed. It also refuses to deploy over targetless rows, and
  it did refuse once, on a row left behind by a test.
- **Hardened after the session's independent review** (`20261231110000_milestone_guard_hardening`):
  - the guard refused nothing when it could not see the transaction. Under RLS, another tenant's
    transaction reads as no row, the comparisons became NULL, and a milestone could be filed against
    it with any date and amount. It now refuses a missing or foreign transaction;
  - the term is checked only when the due date or target is set or changes. A milestone left out of
    term by a later change to the transaction can still be cancelled or revised (since ADR-031 the
    transaction's term cannot move under an open milestone, so this no longer arises);
  - the cited report is locked `FOR SHARE`, so an amendment cannot supersede it between the check
    and the commit;
  - the confirming and cancelling users are `ON DELETE RESTRICT`, which the CHECKs already
    required in effect. A canceller goes only with a cancellation, and a note only with an
    achievement;
  - the `milestone.set` audit entry now carries the description.

## Verification

- **Unit** (`modules/milestones/domain/model/*.spec.ts`, 17 tests):
  - the progress arithmetic: 80 of 100 t is 80%; 99.999 is not 100; progress is capped at 100%;
    a repayment is met on the crossing repayment's date; on time vs late; cancelled wins;
  - the aggregate's refusals: wrong-kind target, outside the term, above the capital, a revision
    that changes nothing, a draft or foreign report, a volume milestone ticked by hand, a change
    after achieved or cancelled.
- **Integration** (`tests/integration/src/milestones.int.spec.ts`, 11 tests), run as `prudent_app`
  with no WHERE clauses: RLS reads (Prudent, both parties, nobody else, no other tenant) and writes
  (Prudent only); every CHECK and trigger rule, including a well-formed cancelled insert and a
  cross-tenant transaction; cancelling after the term moves; no delete.
- **Proven by injection:** each review fix was broken and its own test watched fail: the
  cross-tenant guard, the insert-open guard, the term-only-on-change rule, both new CHECKs, and the
  audit description. The `FOR SHARE` lock runs on every achieve in the suites, but no concurrency
  test proves the race it closes.
- **E2E** (`tests/e2e/src/milestones.e2e.spec.ts`, 9 tests). One history on Alpha:
  - set three milestones;
  - a draft report moves nothing;
  - publishing 80 t moves procurement to 80% and leaves it overdue;
  - an activity is refused from a draft, then confirmed from the published report;
  - a ₦10m repayment meets the ₦30m milestone on its date for both parties;
  - a reschedule is audited with its reason and its old date;
  - achieved and cancelled are final;
  - Investor B and another investee get a 404 and empty lists;
  - the database refuses the same things when written to directly.
