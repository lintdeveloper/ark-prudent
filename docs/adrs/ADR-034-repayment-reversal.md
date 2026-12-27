# ADR-034: A repayment recorded in error is reversed by a compensating entry, never edited

**Status:** Accepted — built in S1/session-18 and merged to develop (PR #15); portal screen (reverse) S1/session-29; running in the assessment demo, not in production
**Date:** 2026-12-25 · **Session:** S1/session-18
**Supersedes / amends:** amends ADR-033 (a closure no longer waits on procurement and repayment
milestones, which are computed and never stored as met); builds on the principal ledger of ADR-026

## Context

- Repayments are an append-only ledger: `principal_repayments` refuses UPDATE and DELETE from any
  role, and the outstanding principal is computed from it (capital − sum of the ledger). That is
  what makes exposure trustworthy, and it means a repayment typed with the wrong amount, posted to
  the wrong transaction, or recorded for a transfer that later bounced could not be corrected at all.
- The consequence is not cosmetic. A wrong repayment understates the outstanding principal, which
  understates the investor's and Prudent's exposure, can meet a repayment milestone that was not met,
  and — since ADR-033 — can let a transaction close with money still owed. Once it closes, nothing
  can be recorded under it.

### Scope reconciliation

The remediation brief asked to reconcile this against the assessment and "the v1.2 architecture
plan". **No v1.2 architecture plan exists** in the repository, its history, or the documents given
with the assessment; this was checked, not assumed. The assessment itself
(`docs/product/ark-assessment.md`) has no reversal requirement. It does require that repayments are
recorded, that outstanding exposure updates automatically, and that the record is auditable (A1, A7,
A11). An exposure figure that a single typo makes permanently wrong does not meet the second, and an
edit-in-place would break the third. A compensating entry meets both, so reversal is **in scope**
and built here, deliberately small.

## Decision

1. **A reversal is a new row in the same ledger**, never a change to the original. It has a
   negative `amount_kobo` equal to the whole repayment, `reverses_repayment_id` naming it, a
   `reversal_reason` (1–500 characters, trimmed), its own `reference` (unique per transaction, shared
   with repayments), the recorder, and a date. Because the row is negative, every existing `SUM` over
   the ledger — the over-repayment trigger, the closure guard, the grant-ending and
   organization-archive guards, transaction reads and exposure — nets correctly with no change.
2. **Whole repayments only.** A partial correction is a reversal plus a new repayment for the right
   amount. Partial reversal would make "which part of this was undone?" a question with no row to
   answer it.
3. **Once, and never a reversal of a reversal.** A unique partial index
   (`principal_repayments_reversed_once`) refuses a second reversal of one repayment from any
   writer; the guard refuses naming a reversal. To undo a mistaken reversal, record the repayment
   again.
4. **Same transaction, same tenant.** A composite foreign key
   `(reverses_repayment_id, transaction_id) → (id, transaction_id)` makes a reversal of another
   transaction's repayment impossible to store.
5. **Dated today, but never before the repayment it reverses.** Exposure history is read by date;
   a reversal dated earlier than its repayment would make the past briefly negative.
6. **Prudent administrators only.** Recording a repayment is open to analysts; undoing one moves
   exposure back up and can reopen a met milestone, so it needs the higher role. The database
   trigger checks the recorder is an active `prudent_admin` membership of the tenant, so a direct
   write cannot bypass it.
7. **Never under a closed transaction.** A reversal there is refused (409 `transaction_closed`) by
   the application and by the existing closed-transaction guard, for every role including the
   owner. **A reversal never reopens a closed transaction.** If money genuinely comes back after
   closure, that is a new financial event outside this system's current scope (see Limitations).
8. **Idempotent by reference.** Re-sending the same reference for the same repayment returns the
   original reversal with 200 and `Idempotent-Replayed: true`; the same reference for anything else
   is 409 `reference_taken`.
9. **Serialised with every other ledger write.** The handler takes the transaction row
   `FOR UPDATE` first, as recording a repayment and closing do, so a reversal racing a closure
   either lands first (and the closure is refused for the outstanding principal) or after (and is
   refused because the transaction is closed). Never both.
10. **Visible to both parties.** The reversal appears in the repayment ledger with `kind:
"reversal"` and the reason; the original shows `reversedBy`. `repayment.reversed` is an audit
    event both the investor and the investee read in the transaction's activity.
11. **Milestone progress excludes reversed pairs.** A repayment milestone is met by the repayment
    that first takes the running total to the target. The read now leaves out a reversed repayment
    and its reversal, so a repayment that once met a target and was reversed no longer meets it, and
    the corrected repayment meets it on its own date.

### Wire shape

`Repayment.amount` stays a positive magnitude (money on the wire is never negative); `kind` says
which way it moves the balance. Repaid = sum of repayments − sum of reversals.

```json
{ "id": "…", "kind": "reversal", "amount": "5000000000", "reference": "REV-1",
  "reverses": { "repaymentId": "…", "reason": "Transfer bounced" }, "reversedBy": null, … }
```

`POST /v1/transactions/:id/repayments/:repaymentId/reversal` `{ reference, reason }` →
201 `RecordedRepayment` · 200 replay · 400 · 403 · 404 · 409 `repayment_already_reversed`
(`meta: { reversalId, reference }`) · 409 `repayment_not_reversible` · 409 `reference_taken` ·
409 `transaction_closed`.

## Found while building: closure waited on milestones that are never stored as met

Driving the scenario end to end exposed a defect in ADR-033. A closure was refused while _any_
milestone was `open`. Procurement and repayment milestones are never stored as achieved (ADR-030):
they are computed from the published report and the repayment ledger when read, so they stay
`open` permanently. A transaction with a repayment milestone therefore could not close even when
repaid in full and the milestone met — except by cancelling a milestone that had in fact been met,
which falsifies the record.

Migration `20270105090100_closure_counts_activity_milestones` changes one clause of
`prudent_guard_transaction_update`: open work is an open **activity** milestone, the only kind a
person confirms or cancels. The application's count matches. ADR-033 is amended accordingly.

### Also found: shutdown waited for a whole alert sweep

The full e2e run failed intermittently with the sweeping API exiting 1: `shutdown exceeded
25000ms; forcing exit`. `AlertSweepService` (ADR-032) waited for the pass in flight before
shutting down, and a pass walks every tenant, so shutdown time grew with the tenant count — 2,035 in
the local test database. In production the same thing would turn a deploy's SIGTERM into a forced
exit mid-pass. A pass now takes no further tenants once shutdown begins; the ones in flight finish,
and the next instance's pass covers the rest. Unit-tested and proven by injection.

## Consequences

- Exposure is correctable without editing history; the original row, its reversal and the reason
  are all permanent and audited.
- Every reader of `amount_kobo` must treat it as signed. The two SQL reads that return individual
  rows (`repayment-read`, the aggregate's ledger load) return `abs()` plus the kind. A new reader
  that sums gets the right answer by default; one that lists must use the same pattern.
- **Amendment rules are left as they are.** ADR-031 refuses lowering capital below what has been
  repaid and some changes once a repayment exists; those read the ledger with reversals included.
  A fully reversed repayment still counts as "a repayment exists" for those rules. That is
  conservative — it can refuse an amendment that would now be safe, never allow an unsafe one —
  and was kept to avoid widening this session.

## Limitations (deferred by design)

- No partial reversal; no reversal of a reversal (re-record instead).
- No post-closure correction. Reopening a closed transaction is a separate decision with its own
  audit and access consequences (the investor's grant has ended) and is not built.
- No approval step (maker-checker) for a reversal: one administrator records it. The reason and the
  audit entry are the control today.
- Not deployed.

## Verification

- Unit: the aggregate's reversal rules (net repaid, date floor, replay, reference reuse, once only,
  never a reversal, closed refused, re-recording after reversal).
- Integration (`tests/integration/src/repayment-reversal.int.spec.ts`, runtime role and owner):
  whole amount only, once only for both roles, never a reversal, same transaction only, kind/reason
  CHECK, date floor, admin-only recorder, RLS refuses parties, append-only, closure refused while the
  reversed principal is outstanding, refused under a closed transaction. `closure.int.spec.ts`:
  closes with computed milestones still stored open.
- E2E (`tests/e2e/src/repayment-reversal.e2e.spec.ts`): repay → milestone met → reverse →
  outstanding, exposure and milestone all restored → closure refused → re-record → close; replay,
  double reversal, reversal of a reversal, analyst/verifier/party 403, after closure 409; two
  concurrent reversals (one 201, one 409, five rounds); reversal racing closure (never closed with
  principal outstanding, six rounds); both parties see the ledger and `repayment.reversed`; another
  investor 404; audit chain intact.
- Injection, each restored and fingerprinted: aggregate netting, once-only and never-a-reversal
  rules, milestone exclusion, app closure count; database unique index, the reversal checks in the
  trigger, the closure guard's milestone clause, and the `audit_read` policy entry.
