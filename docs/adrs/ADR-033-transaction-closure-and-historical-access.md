# ADR-033: A transaction closes when nothing is owed or open, and its investor keeps reading it

**Status:** Accepted — built in S1/session-17 and merged to develop (PR #13); hardened in S1/session-17.1; portal screens (close, the closed state, access) S1/session-29; running in the assessment demo, not in production; amended by ADR-034
**Date:** 2026-12-25 · **Session:** S1/session-17
**Supersedes / amends:** amends ADR-023 (a grant records HOW it ended, and an investor whose grant
ended by closure keeps read-only sight); resolves gap 1 of ADR-032's "Remaining backend gaps"
**Amended by:** [ADR-034](ADR-034-repayment-reversal.md): only an open **activity** milestone is open
work. Procurement and repayment milestones are computed and never stored as met, so counting them
made a transaction with a repayment milestone impossible to close honestly.

## Context

- `transactions.status` was `active` or `closed`, but no route set `closed` and none ended an access
  grant; only a direct database write did (ADR-032, gap 1). The e2e for the alert rules closed a
  transaction by an owner `UPDATE`, with no reason, no actor and the investor's access left active.
- The brief (§3C) says an investee cannot revoke access "while the relevant contractual obligations
  remain in effect". Access therefore ends when the obligation does, which is when the transaction
  closes.
- Ending a grant hid the transaction from the investor completely (ADR-023's RLS reads an active,
  in-window grant). An investor whose deal is repaid still needs its reports, repayments and history
  for its own records and audits. That was a defect, not a decision anyone had made.
- Over the same tables, the services already refuse most writes on a closed transaction in one place
  each, but nothing refused them as a rule.

## Decision

**Closing.** `POST /v1/transactions/:id/close` with `{ reason }` (trimmed, 1–500 characters),
`prudent_admin` only. In one database transaction it:

1. locks the transaction row (`FOR UPDATE`, the same lock every repayment takes first);
2. counts what is still open and locks the active grant;
3. refuses, with nothing written, when:
   - principal is outstanding, computed from the repayment ledger → 409
     `transaction_principal_outstanding`, `meta: { outstandingPrincipal, currency }`;
   - an activity milestone is open (amended by ADR-034), a report is a draft or submitted, or a recommendation is open → 409
     `transaction_open_work`, `meta` counting each;
   - it is already closed → 409 `transaction_closed`;
4. sets `status='closed'`, `closed_at=now()`, `closed_by_user_id` and `closure_reason`;
5. ends the active grant with `end_kind='transaction_closed'` and the same reason;
6. appends `transaction.closed` and `access_grant.ended` to the audit trail.

Any failure rolls all of it back. Unresolved **alerts** may remain open: staff can still acknowledge
or resolve one afterwards, and nothing else about it changes. A transaction whose grant was already
ended some other way can still be closed; the closure ends nothing more.

**Closed is final**, enforced by trigger for every role, the schema owner included:

| Rule                                                                                                                                    | Constraint name in the error           |
| --------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------- |
| a closure changes only the status and the closure columns                                                                               | `transactions_closure_only`            |
| `closed_at` is the commit's own `now()`, never backdated                                                                                | `transactions_closed_now`              |
| nothing is outstanding at the moment of closure                                                                                         | `transactions_closed_with_outstanding` |
| no open milestone, unfinished report or open recommendation                                                                             | `transactions_closed_with_open_work`   |
| the closer is active Prudent staff of the same tenant                                                                                   | `transactions_closed_by_prudent`       |
| no active grant survives the closure (checked at COMMIT, deferred)                                                                      | `transactions_closure_ends_access`     |
| a closed transaction never changes, and never reopens                                                                                   | `transactions_closed_is_final`         |
| a grant ends "by closure" only if its transaction is closed                                                                             | `access_grants_closure_kind`           |
| nothing new is recorded under it: repayments, amendments, milestones, reports, evidence, returns, recommendations, alerts, observations | `transaction_closed`                   |

The service checks first and answers 409 with a reason a person can act on; the triggers are the
backstop for any path that skips the service.

**Historical access.** A grant records how it ended: `end_kind` is `transaction_closed` or
`access_ended` (every grant ended before this ADR was backfilled to `access_ended`). An investor sees
a transaction when it holds an active, in-window grant, **or** when the transaction is closed and its
own grant ended by that closure. The rule is in both layers:

- the application predicate (`visibility.ts`), which every read and every child query joins;
- the `record_access` RLS policy on `transactions`, which every child table's policy delegates to, so
  repayments, reports and their evidence, milestones, alerts, recommendations, amendments and grants
  follow it with no change of their own. `audit_read` adds `transaction.closed` and
  `access_grant.ended` to the party events, so both appear in the activity history.

It is **read-only**. Investors reach no write route (role check), and the closed-transaction
triggers refuse every write under the transaction whoever makes it. A grant ended any other way
(`access_ended`) ends sight, as before, and a later closure does not restore it. Another investor
never sees the transaction.

## Alternatives

- **Keep sight with an `ended` grant regardless of how it ended.** Rejected: ending access early
  (a dispute, an assignment of the financing) must still remove sight. The end kind is what
  separates the two.
- **Leave the grant active after closure and let RLS treat "closed" as read-only.** Rejected: the
  brief describes access ending with the obligation, and an active grant on a closed deal would make
  every future rule that trusts "active grant" wrong.
- **Allow closing with open work and close it automatically.** Rejected: cancelling a milestone or
  withdrawing a recommendation needs a person's reason. The 409 names what is open.
- **Require every alert resolved.** Rejected: an alert can describe a loss nobody can now resolve;
  it remains on the record and staff can resolve it later.

## Consequences

- **Exposure.** `GET /v1/market/exposure` values only active transactions: a closed one is repaid
  and its stock sold, so its last verified volume must not count as goods at market. Portfolio and
  book exposure still list closed transactions (capital deployed and repaid are lifetime figures)
  and they add nothing to outstanding principal; that was already true for investees and Prudent.
- Repayments and closure on the same transaction serialize on its row lock: a closure that waits for
  a repayment sees it, and a repayment that waits for a closure is refused. Tested concurrently.
- Migrations `20270103090000_transaction_closure`, `20270103090100_closure_ends_active_access`
  (the deferred check first required a grant ended by the closure, which wrongly refused closing a
  transaction whose grant had already ended otherwise) and `20270103090200_closed_guard_field_access`
  (the write guard read `NEW.status` on tables without one, so its refusal surfaced as "record has
  no field status"; the write was still refused). All additive: the first was never edited after it
  was applied.
- The first migration refuses to run if any transaction is already `closed`, because such a row has
  no closer or reason. Locally, 8 sample `TX-MERIDIAN-LITHIUM` rows closed by the old alert-rules
  e2e were reopened first; no deployed database exists yet.
- **Deliberately not built:** reopening a closed transaction (a mistaken closure needs a new ADR, not
  an override); reversing a repayment (session 18 decides); closing more than one transaction at once.

## Session 17.1 hardening (2026-12-25)

**Alerts on a closed transaction: an allowlist, not a status test.** The first guard allowed any
UPDATE of such an alert whose status moved to `acknowledged` or `resolved`, whatever else the
statement changed. The general alert guard keeps identity, origin, title, detail and threshold
fixed, but not `severity`, `facts`, the cleared pair or the acknowledgement fields. Reproduced as
the schema owner, each statement rolled back: acknowledge + `severity`, acknowledge + `facts`,
resolve + `severity`, resolve + `facts`, and resolve + a forged acknowledgement all succeeded.
Migration `20270104090000_closed_alert_update_allowlist` replaces the guard with what the
application actually writes:

- **acknowledge** (`open` → `acknowledged`): only the three acknowledgement fields and `updated_at`;
- **resolve** (`open`, `acknowledged` or `cleared` → `resolved`): only the three resolution fields,
  `updated_at`, and the cleared pair set to NULL; an earlier acknowledgement is kept exactly
  (`acknowledged_at` compared to the millisecond, because the application writes back every column
  it loaded through a JavaScript `Date`).

Everything else is refused with `transaction_closed`. The general guard and CHECK constraints still
apply on top, so resolved stays final.

**Drift.** `pnpm db:drift` runs `prisma migrate diff --from-config-datasource --to-schema
prisma/schema.prisma --script --exit-code`, which exits 0 when the database and the schema agree
(and 2 when they differ) and then prints `-- This is an empty migration.` The "1" reported in
Session 17 was a `grep -c` of that line, i.e. one empty-migration line: no drift. It was never a
count of differences.

## Verification

- Unit: `transaction.aggregate.spec.ts` (`Transaction.close`), `visibility.spec.ts` (history clause).
- Integration, as `prudent_app` and the owner: `tests/integration/src/closure.int.spec.ts` (22 tests;
  7 added in Session 17.1 for alerts on a closed transaction).
- E2E against the built API: `tests/e2e/src/transaction-closure.e2e.spec.ts` (11 tests, including
  concurrent repayment against closure and two closures at once; Session 17.1 added the investor's
  published and superseded reports with evidence downloaded byte for byte, the alert acknowledged and
  resolved through the API after closure, and a grant ended otherwise staying blind after closure), and `alert-rules.e2e.spec.ts`,
  which now closes through the route.
- Proven by injection, each restored and re-run green: the outstanding, open-work and finality checks
  in the aggregate; the history clause in the application predicate; the active-transaction check on
  drafting; the grant ending inside the closure; closed deals left out of market exposure; the RLS
  history clause; the repayment trigger; the commit-time check. Session 17.1: the vulnerable alert
  guard restored fails 4 of the 7 alert tests, and the application history clause removed fails the
  report and evidence history e2e.
