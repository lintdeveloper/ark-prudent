# ADR-031: Organizations and transaction terms are records Prudent maintains, and every change is kept

**Status:** Accepted — built in S1/session-15 and merged to develop (PR #10); portal screens: change terms and history S1/session-29, organisations S1/session-30; running in the assessment demo, not in production
**Date:** 2026-12-25 · **Session:** S1/session-15
**Supersedes / amends:** amends ADR-030 (§Consequences, "the term is checked only when the due
date or target changes … a milestone left out of term by a later change to the transaction can
still be cancelled"): a transaction's term can no longer move under an open milestone, so that
state cannot arise. Builds on ADR-023 (record-level access) and ADR-024 (append-only audit).

## Context

- §3A of the brief has Prudent "create and manage investee profiles and transaction records".
  Until this session neither existed as an operation: organizations came only from seed data and
  held a name and a type, and a transaction could be opened but never changed.
- This was a planning miss, not a decision. Sessions were planned from the §6 workflow and the
  acceptance checks A1–A10, the seeded organizations hid the gap, and no plan traced every §3
  bullet to a route. This ADR closes it; the CHANGELOG and the brief's acceptance table now trace
  §3A to A11.
- Research, with sources, is summarised under **Sources**. Two findings shape the design:
  - A Nigerian company is identified by its **CAC registration type and number together**: RC,
    BN, IT and LLP numbers are separate sequences, so the same digits can belong to a company and
    an incorporated trustee.
  - Loan and trade-finance systems keep **two kinds of change** apart: fixing what was entered
    wrong, and recording what the parties agreed to change (UCP 600 art. 10, LMA amendments and
    waivers, Mambu's reschedule and refinance). An independent monitor _records_ an agreed change;
    it does not run the consent.

## Options

| Question                     | Option                                                      | Verdict                                                                                                                                         |
| ---------------------------- | ----------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| How an organization is keyed | Name only                                                   | Rejected: two companies can trade under near-identical names, and one company is entered twice under two spellings                              |
|                              | **CAC type + number, unique per tenant; a name check too**  | **Chosen**: the registry's own key, and a look-alike name is held for confirmation rather than refused                                          |
| Identity documents           | Store directors' BVN, NIN, ID scans                         | Rejected: CBN's BVN framework limits who may hold a BVN, NDPA s.24(1)(c) requires minimisation, and a monitor needs none of it                  |
|                              | **Record the verification OUTCOME only**                    | **Chosen**: who checked, when, and where the check is filed                                                                                     |
| Removing an organization     | Delete                                                      | Rejected: every report, alert and audit entry names it                                                                                          |
|                              | **Suspend (reversible) and archive (final)**                | **Chosen**                                                                                                                                      |
| Changing transaction terms   | Edit in place                                               | Rejected: the investor could not tell what changed, or why                                                                                      |
|                              | Effective-dated term versions (bitemporal)                  | Rejected for now: no figure in the platform is yet computed "as at" a past date, and alerts already snapshot the terms they were raised against |
|                              | **Current terms on the row + an append-only change record** | **Chosen**: the old value of every changed field is stored, so any past state can be rebuilt by walking the record back without recomputation   |

## Decision

### Organizations

1. **A profile**: legal name, trading name, country, CAC registration (type and number together),
   tax ID (optional and free text: the 2026 Tax ID scheme is not settled — see Sources), address,
   a contact (name, email, phone), and, for an investee only, the commodities it trades. Personal
   identifiers are never stored.
2. **A Nigerian investee must carry its CAC registration**; a CAC registration belongs only to a
   Nigerian company. A number is stored without its prefix ("RC 1234567" is RC + 1234567).
3. **One record per registration** per tenant (a unique index on country, type and number), and one
   per legal name (the existing unique index). A **look-alike name** — the same once case,
   punctuation and suffixes such as Ltd, Limited, PLC, Nigeria and Ventures are stripped, by
   trigram similarity of 0.6 or more — is refused with `organization_possible_duplicate` and the
   matches, until the request is sent again with `confirmDuplicate: true`.
4. **Verification** records an outcome: who, when, and a reference to where the check is filed.
   Changing a fact it vouched for (name, registration, country) **clears it**.
5. **Lifecycle**: `active` ⇄ `suspended` → `archived`.
   - Suspended: no new transaction, its members are refused (`membership_inactive`), and its
     records stay. Reactivating restores both.
   - Archived: read-only for good, and only when no transaction it is party to has principal
     outstanding (`organization_has_outstanding_principal`).
   - Prudent's own organization always stays active. Nothing is ever deleted.
6. **Who changes what**:
   - Prudent operators (`prudent_admin`, `prudent_analyst`) create, edit with a reason, and verify;
   - only `prudent_admin` suspends, reactivates and archives;
   - a member of an organization changes **its own contact details and nothing else**
     (NDPA s.24(1)(e): accurate and up to date). Another organization it can see is a 403; one it
     cannot see is a 404.
7. **Who sees what**: Prudent sees every organization in the tenant; a member sees its own and its
   counterparties on transactions it can see.

### Transaction terms

8. **A change of terms is a correction or an amendment**, never a silent edit.
   - A **correction** fixes a data-entry error and is true from the start. It carries a reason.
   - An **amendment** records a change the parties agreed. It carries the amendment's reference
     and the date it takes effect, and may carry a reason.
   - Each is one numbered, gapless, append-only record holding **every changed term, old and new**,
     who made it and when. Both parties read the same history.
9. **What may change, and when.**
   - Never: the reference, the currency, the investee. **The investor never changes**: financing by
     another investor is a transfer (a novation, in LMA terms), which needs its own access-grant
     handover and is not built; it is refused with `transaction_transfer_not_supported`.
   - **Commodity, unit and start date are fixed once a report or a repayment exists**
     (`transaction_term_locked`): a new unit would silently rescale every verified volume, and CBN's
     prudential guidelines keep a restructured facility's original start.
   - Capital, volume, prices, maturity and the deviation threshold may change, as long as the term
     still covers **every repayment received, every report period and every open milestone**, and
     the capital still covers **the principal repaid and every open repayment target**. A capital
     increase that would reopen an obligation whose investor access has ended is refused.
   - A request that changes nothing is refused.
10. **History is not rewritten.** An alert already raised keeps the threshold and expected volume it
    was raised against. Exposure and verified metrics are computed from the current terms, so they
    move with an amendment — that is the point of recording one.

### Enforcement: the database decides, for any writer

- `organizations`: CHECKs for every field's shape, the registration pair, a CAC registration only in
  Nigeria, commodities only for an investee, and verification all-or-none; the
  `prudent_guard_organization` trigger (identity and type immutable; an archived organization never
  changes; a member changes only contact fields; archiving refused while principal is outstanding);
  no delete; RLS (create and edit by Prudent, contact edits by the organization's own members).
- `transactions`: the update guard refuses each rule in §9 by name, and a **deferred constraint
  trigger refuses, at commit, any change of terms with no correction or amendment recorded in the
  same database transaction**, the owner role included.
- `transaction_amendments`: CHECKs for the kind's required fields; a trigger that numbers them in
  order without gaps and stamps the time; append-only; written only by Prudent.
- The API applies the same rules first, in the Organization and Transaction aggregates, so a refusal
  names the field and the reason. The database is the backstop for any other writer.

### Routes

| Method and path                         | Roles                              | Responses                                                                                                                     |
| --------------------------------------- | ---------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| `POST /v1/organizations`                | `prudent_admin`, `prudent_analyst` | 201 `OrganizationProfile` · 400 · 403 · 409 `organization_possible_duplicate`, `registration_taken`                           |
| `GET /v1/organizations?type=&status=`   | all five roles                     | 200 `OrganizationProfile[]`, paged                                                                                            |
| `GET /v1/organizations/:id`             | all five roles                     | 200 · 404                                                                                                                     |
| `PATCH /v1/organizations/:id`           | `prudent_admin`, `prudent_analyst` | 200 · 400 (a reason is required) · 403 · 404 · 409 `organization_archived`, `registration_taken`                              |
| `PATCH /v1/organizations/:id/contact`   | all five roles, own organization   | 200 · 400 · 403 (another organization) · 404 · 409 `organization_archived`                                                    |
| `POST /v1/organizations/:id/verify`     | `prudent_admin`, `prudent_analyst` | 200 · 400 · 403 · 404 · 409 `organization_archived`                                                                           |
| `POST /v1/organizations/:id/suspend`    | `prudent_admin`                    | 200 · 400 · 403 · 404 · 409 `organization_status_unchanged`, `organization_archived`                                          |
| `POST /v1/organizations/:id/reactivate` | `prudent_admin`                    | 200 · as suspend                                                                                                              |
| `POST /v1/organizations/:id/archive`    | `prudent_admin`                    | 200 · as suspend · 409 `organization_has_outstanding_principal`                                                               |
| `POST /v1/transactions/:id/amendments`  | `prudent_admin`, `prudent_analyst` | 201 `{ transaction, amendment }` · 400 · 403 · 404 · 409 `transaction_term_locked` · 422 `transaction_transfer_not_supported` |
| `GET /v1/transactions/:id/amendments`   | all five roles                     | 200 `TransactionAmendment[]` in sequence, paged · 404                                                                         |

Audit events: `organization.created`, `.updated` (each changed field old and new, the reason,
whether verification was cleared), `.contact_updated`, `.verified`, `.suspended`, `.reactivated`,
`.archived`; `transaction.amended`.

## Consequences

- §3A is built end to end, and A11 proves it as one history through the running API.
- **A bug found by A11, fixed in-session.** The first migration narrowed the organization read
  policy and forgot the step before a member exists: the API resolves a caller's membership with
  only the tenant set. Every investor and investee was refused as not a member. The integration
  suite sets the organization context directly and never takes that path; the end-to-end scenario
  did. `20270101110000_organization_read_before_membership` restores tenant-wide reads when no
  organization is set — only the system's own pre-membership flows run that way — and an
  integration test now covers it (proven by putting the broken policy back).
- **Hardened after the session's independent review** (7 findings, all fixed and each proven by
  injection; `20270101120000_review_hardening`):
  - the deferred check accepted **any** amendment row in the same transaction, so a change could be
    filed under a record describing another. The record must now name exactly the changed terms,
    each old and new value in the API's wire form;
  - a capital increase could reopen an obligation of an **archived** organization. Refused in the
    aggregate and the update guard;
  - opening a transaction read the parties' status without a lock, so it could commit alongside a
    suspension or archive of the same organization. The parties are now read `FOR SHARE`, in the
    trigger and in the repository; an integration test holds a suspension open and proves the
    opening waits and is refused;
  - an organization's **country** could not be corrected, though it is a verified fact;
  - a unique-key clash from a concurrent edit was a 500; it is now `registration_taken` or a name
    error;
  - a pasted registration prefix that named another type was silently dropped; it is refused;
  - a member's own organization id in uppercase was treated as another organization's.
- An amendment and a correction carry the same weight in the database; the difference is in what
  they must cite. A capital increase can be entered as a correction (a mistyped figure); the record
  says which it was and why.
- **Deferred by design**, each with what would re-open it:
  - **Transfer to another investor** (novation): needs an access-grant handover on a transfer date,
    a split of repayments by date and the new investor's KYC. Refused clearly today.
  - **Four-eyes approval** of a profile or term change: research found it standard where a change
    moves money or access; neither does here, and Prudent's team is small. Every change is
    attributable and reasoned instead. Re-open when an amendment can change who sees a record.
  - **Effective-dated terms** ("what were the terms on 1 March?"): the change record can rebuild
    them; no figure needs them yet.
  - **Merging duplicate organizations**: the look-alike check prevents most; a merge would re-point
    every transaction and membership.
  - **Notifying both parties of an amendment** by email: they read the history in the API today.
  - **Registry status from CAC** ("struck off"), kept separate from the platform status: needs a
    CAC data provider.
  - Portal screens for all of the above.

## Verification

- **Unit**: the Organization aggregate (15 tests: registration rules, look-alike-free creation,
  only-what-changed diffs, verification cleared by a vouched fact, lifecycle, archived is final,
  Prudent never suspended) and `Transaction.amend` (6 tests: diff and event, amendment fields,
  no-op and transfer refused, terms locked by a report or a repayment, term covering repayments,
  report periods and milestones, capital covering repaid principal, repayment targets and ended
  access).
- **Integration**, as `prudent_app` with no WHERE clauses: `organizations.int.spec.ts` (10:
  create Prudent-only; one per registration; shapes; verification; read scoping by role; reads
  before a membership is resolved; self-service contact edits; immutable identity; archive rules;
  suspended locks out) and `transaction-amendments.int.spec.ts` (8: no unrecorded change by any
  role, owner included; numbering; basis; immutable reference and currency; terms locked by
  evidence; maturity and capital bounds; history read by both parties; append-only).
- **E2E** — A11, `tests/e2e/src/organizations.e2e.spec.ts`, 14 steps of one history (see the
  module doc comment): creation and look-alikes, first user invited and signed in, transaction
  opened, corrected and amended with Investor A's exposure moving by exactly the capital change,
  terms locked by a repayment, self-service contact, verification cleared, suspension and
  reactivation, archive refused and allowed, and the audit trail.
- **Proven by injection**: 39 in all, each watched fail on its own test and restored: 18 database
  rules (14 guard rules and the read-before-membership policy before the review, 3 from it), 16 domain and contract rules, and 5 handler or repository
  rules through A11 and unit tests. The unique-clash mapping is proven against the error shape
  captured from a real violation; the race itself is not reproduced for it.

## Sources

Research notes, with each claim marked verified from a primary source or secondary:

- CAC registration types and overlapping sequences: VLO Law Firm's CAC registry guide; the Dojah
  CAC lookup API (fields returned: name, RC/BN number, type, status, address).
- Identity data: CBN, _Revised Regulatory Framework for BVN Operations_ (2021); Nigeria Data
  Protection Act 2023, s.24 (minimisation, accuracy) — read.
- Tax ID: Nigeria Tax Administration Act 2025 and the NRS/JRB notice of May 2026 (secondary; the
  business Tax ID format conflicts between sources, so the field is optional and unvalidated).
- Amendments: UCP 600 art. 10 (secondary — ICC text paywalled); LMA amendments and waivers
  (secondary, SEC-filed facility agreements); Mambu loan life cycle and rescheduling (primary);
  Oracle Banking Credit Facilities amendment approval and maker-checker (primary); CBN Prudential
  Guidelines 2010 on restructured facilities (secondary); covenant-reset practice (secondary).
- Audit expectations: ISA 230 (primary; the auditor's own file, used as a benchmark).
