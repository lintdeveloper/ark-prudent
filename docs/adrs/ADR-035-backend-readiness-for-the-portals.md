# ADR-035: Backend readiness for the portals: typed client, contract layout, keyset paging, dashboard composition, scheduler scaling, tenant-safe references

**Status:** Accepted — built in S1/session-19 and merged to develop (PR #16); running in the assessment demo, not in production
**Date:** 2026-12-25 · **Session:** S1/session-19
**Supersedes / amends:** resolves gaps 3 and 5 of ADR-032's "Remaining backend gaps" (by decision);
amends ADR-024 (cursors are opaque, and the book-wide lists page in SQL); strengthens ADR-007 (no
reference can cross a tenant)

## Context

The backend is feature-complete against the assessment (ADR-032). Before three portals are built
on it, six things stood between "the API works" and "the API is easy and safe to build on":

1. `@ark-prudent/api-client` was a transport (`request(path, schema)`) with no routes on it: each
   portal would have re-typed every path, verb and schema, and drifted.
2. `packages/contracts/src/monitoring.ts` held 591 lines across six unrelated areas.
3. Every list read its whole visible set and sliced it in memory (`paginate`). Fine for a demo book,
   linear in the book for the lists that grow with it.
4. ADR-032 left the dashboard summary endpoint undecided (gap 3).
5. ADR-032 noted the alert sweep runs in every API instance (gap 5) without a plan for more than one.
6. Of the schema's 73 foreign keys, 50 do not carry `tenant_id`, and PostgreSQL checks a foreign
   key **without** row-level security.

The direction for this session: no general refactoring. Keep the modular monolith, the use-case
handlers and every response shape; change what materially helps the portals consume the backend.

## Decisions

### 1. A feature-level typed client

`createPrudentApi(createPrudentClient({ baseUrl, getAccessToken }))` gives one method per route,
grouped as the API is: `auth`, `me`, `organizations`, `memberships`, `invitations`,
`transactions` (with `repayments`), `exposure`, `market`, `reports`, `milestones`, `alerts`,
`recommendations`, `audit`. Request types are the contracts' own `z.input`, so a portal cannot send
what the API would refuse at compile time; every response is validated against its contract schema
and a mismatch is a `ContractViolationError`, never rendered. Lists return
`{ items, perPage, nextCursor }`; `allPages()` follows the cursor for exports. Idempotent writes
(record and reverse a repayment) return `{ data, replayed }`. Evidence downloads return bytes with
the stored file name. Path segments are URL-encoded, so an id can never change the route.

The client is proven against the BUILT API by `tests/e2e/src/api-client.e2e.spec.ts`, which uses
nothing else: every read route for each role that may call it, the refusals for the roles that may
not, and the write lifecycles a portal drives (repayment with replay and reversal; report from draft
to published with evidence downloaded byte for byte; milestone, alert and recommendation
lifecycles). Writing it, the client's types refused three wrong requests the test itself had
guessed (a `boolean` for a query string, a revision without its required `reason`, a field name
that does not exist) — the point of having it.

### 2. Contracts split by area, nothing renamed

`monitoring.ts` became `primitives.ts` (money, decimals, dates, `PersonRef`, `ReportRef`),
`transactions.ts`, `reports.ts` and `alerts.ts`; the organization and membership shapes moved into
`organizations.ts`. A private duplicate of `ReportRefSchema` in `milestones.ts` was removed in
favour of the shared one. The package's public surface is unchanged: all 105 names the old file
exported are still exported from the package root (checked against the built `dist`), and the
internal `text()` helper is not.

### 3. Keyset paging in SQL for the lists that grow with the book

| List                                               | Order (and seek key)                 |
| -------------------------------------------------- | ------------------------------------ |
| `GET /v1/transactions`                             | `reference, id` ascending            |
| `GET /v1/alerts`, `/v1/transactions/:id/alerts`    | `raised_at, id` descending           |
| `GET /v1/recommendations`, `…/:id/recommendations` | `created_at, id` descending          |
| `GET /v1/reports`, `/v1/transactions/:id/reports`  | `reference, revision, id` descending |
| `GET /v1/transactions/:id/activity`                | `seq` ascending                      |
| `GET /v1/audit` (already, ADR-032)                 | `seq` ascending                      |

A page is `WHERE (k…) > (cursor) ORDER BY k… LIMIT perPage + 1`; the extra row says whether there is
a next page, and the database reads only the page however deep it is. Follow-up reads (an alert's
observations, a report's evidence and returns) are made for the page's rows only.

- **The cursor is the last row's key exactly as PostgreSQL prints it**, selected in the same query.
  A cursor built from the wire shape would carry a JavaScript `Date`, which drops microseconds:
  rows sharing a millisecond would be skipped or repeated. The e2e seeds ten rows inside one
  millisecond (four in one microsecond) and walks them at page sizes 1, 2, 3, 4, 10 and 11.
- **Cursors are opaque** (base64url JSON). Clients pass back `nextCursor`, never build one.
- **A forged or foreign cursor is a 400 `validation_failed` on `cursor`, never a 500.** Each key
  value is checked to cast before it reaches SQL — a real calendar date included: `Date.parse`
  rolls 30 February over to 2 March, which PostgreSQL then refuses (caught by the unit test).
- **Stable under writes.** A row added between pages does not shift the walk (tested).

**Not paged in SQL, deliberately:**

- **Milestones** (`/v1/milestones`, `…/:id/milestones`): their `status` (`upcoming`, `overdue`,
  `achieved`) is computed when read from the published reports and the repayment ledger (ADR-030),
  so a SQL page could not apply the status filter. They stay paged in memory, read whole per
  request. Bounded by the number of milestones the caller can see; revisit with a stored projection
  if a book reaches thousands of open milestones.
- **Per-transaction ledgers and small lists**: repayments, access grants, amendments, an
  organization's memberships, invitations and the organization list. Each is bounded by one
  transaction's or one tenant's size, and they are read whole for their access check already.

### 4. Dashboards are composed from existing endpoints; no summary endpoint

ADR-032 gap 3 is closed by decision: **each portal composes its dashboard from parallel calls**
through the client. Every piece is already one call, scoped by the same visibility rules as
everything else; a summary endpoint would be a second place those rules had to be right, and a
shape that changes whenever a dashboard does.

| Portal          | Dashboard composition (all in parallel)                                                                                                                                                                                  |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Prudent (admin) | `exposure.book()`, `exposure.market()`, `alerts.list({ status: 'open' })`, `reports.list({ status: 'submitted' })` (review queue), `milestones.list({ status: 'overdue' })`, `recommendations.list({ overdue: 'true' })` |
| Investor        | `exposure.portfolio()`, `exposure.market()`, `alerts.list({ status: 'open' })`, `milestones.list({ status: 'upcoming' })`, `reports.list({ perPage: 5 })`                                                                |
| Investee        | `exposure.portfolio()`, `recommendations.list({ status: 'open' })`, `milestones.list({ status: 'upcoming' })`, `alerts.list({ status: 'open' })`                                                                         |

Re-open if a measured dashboard render is dominated by round trips (they run in parallel from the
portal's server, on the same network as the API), or if a figure needs a join no single endpoint
can give.

### 5. The alert sweep's scaling and lease strategy

**Today:** `AlertSweepService` runs in every API instance, one pass every
`ALERT_SWEEP_INTERVAL_SECONDS`, four tenants at a time. It is **correct** with any number of
instances: each transaction is evaluated under its row lock, and the one-unresolved partial index
makes a second instance's identical alert a no-op rather than a duplicate. It is not **efficient**
with more than one: N instances do N passes. One instance is what will be deployed (ADR-019).
Since S1/session-18 a pass stops taking tenants once shutdown begins, so a deploy never waits for a
whole pass.

**When a second instance is deployed**, give the pass a lease, in this order of preference:

1. **A lease row** (`scheduler_leases(name PRIMARY KEY, holder, expires_at)`): a pass starts only
   if `UPDATE … SET holder = me, expires_at = now() + interval WHERE name = 'alert-sweep' AND
(expires_at < now() OR holder = me) RETURNING` returns a row; it renews between tenants and is
   released at the end. Works through the pooled Prisma client, survives a crashed holder (the
   lease expires), and is visible to an operator.
2. Not a session advisory lock: a pass spans many transactions on a pooled client, so the lock
   would be held by whichever connection happened to take it and released when that connection was
   recycled.
3. Not moving the sweep to the worker: its role may not write alerts or the audit trail, and
   widening it was rejected in ADR-032.

Not built now: it would be untestable without a second instance and changes nothing for one.

### 6. No reference can cross a tenant

A foreign key is checked without row-level security, so `transaction_id → transactions(id)` is
satisfied by another tenant's transaction. 20 of the 73 foreign keys carry `tenant_id`; of the 50
that do not, some tables' guard triggers already refused a cross-tenant transaction, but a probe as
the runtime role found the rest open:

- a manual alert filed against another tenant's transaction;
- a transaction whose investor was another tenant's organization;
- every "who did this" column (`created_by_user_id`, `recorded_by_user_id`, `raised_by_user_id`,
  `made_by_user_id`, a membership's `user_id`, …) accepting another tenant's user.

Row-level security still hid such rows from the other tenant, so **nothing leaked**; the records
were simply wrong, and only a direct database write (never the API) could make them.

Migration `20270106090000_same_tenant_references` adds one generic trigger function,
`prudent_guard_same_tenant()`, attached to 14 tables with their (column, parent table) pairs —
42 references. It looks the parent up as the function owner (row-level security would hide the very
row it must compare) and refuses with `foreign_key_violation` unless the parent's `tenant_id`
equals the row's; an UPDATE is checked only when the reference or the tenant changes. Composite
keys that pin a row to the same transaction (an observation's report, a reversal's repayment, a
recommendation's alert, …) are covered through that transaction's own check. Triggers are invisible
to Prisma's drift check, so no schema change was needed (drift exit 0).

A pre-flight refuses the deploy if any cross-tenant reference already exists, naming it. Writing
it found one in the local database: a milestone titled "Cross-tenant", left committed by an earlier
injection proof that removed the milestone guard. It was removed, and the new tests run every
refusal inside a transaction that always rolls back, so an injection can no longer leave one.

The catalog test (`tests/integration/src/tenant-integrity.int.spec.ts`) reads `pg_constraint` and
`pg_trigger` and fails on any foreign key that neither carries `tenant_id`, nor is pinned to the
same transaction, nor is guarded — so the rule holds for foreign keys added later.

## Consequences

- Portals call `createPrudentApi`; a route or contract change breaks the portal at compile time or
  as a `ContractViolationError`, not as a blank screen.
- Cursor values changed format on the converted lists (they were ids or `seq` strings). No client
  built one, the documentation already called them `nextCursor` to pass back, and no portal exists
  yet; the API overview now says they are opaque.
- Every write to a tenant table with a reference pays one indexed primary-key lookup per reference
  that changed.

## Verification

- **Unit:** `keyset.spec.ts` (bound parameters, cursor validation including impossible dates and
  offsets, page cut); `resources.spec.ts` in the client (query strings, path escaping, JSON bodies,
  the replay flag, downloads, `allPages`).
- **Integration:** `tenant-integrity.int.spec.ts` — ten cross-tenant writes refused for the runtime
  role, an UPDATE repointing a reference refused for the owner, and the catalog test.
- **E2E:** `api-client.e2e.spec.ts` (8) and `pagination.e2e.spec.ts` (4: millisecond ties at six
  page sizes, all six SQL-paged lists equal to one big page, stable under an insert, forged and
  foreign cursors 400).
- **Injection**, each restored and fingerprinted:
  - seek comparison `<` → `<=` (repeats rows): 3 paging tests fail;
  - cursor key truncated to milliseconds (the JavaScript `Date` mistake): 2 fail;
  - `risk_alerts_same_tenant` dropped: 3 fail (two writes and the catalog);
  - `transactions_same_tenant` dropped: 3 fail, and no row was committed.
