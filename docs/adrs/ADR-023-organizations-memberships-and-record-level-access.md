# ADR-023: Organizations, memberships and record-level access inside a tenant

**Status:** Accepted — built in S1/session-5, amended in S1/session-7, accepted by the owner in S1/session-9; running in the assessment demo, not in production; amended by ADR-032, ADR-033 and ADR-036
**Amended by ADR-032:** memberships can be suspended, reactivated, ended and change role, guarded by the database.
**Amended by ADR-033:** a grant records how it ended (`end_kind`); a grant ended by closing the transaction leaves its investor read-only sight of it. "Ending investor access" below still holds; the visibility rule gains that one clause.
**Amended by ADR-036:** with a tenant but no organization in scope, `organizations` and `audit_events` admit nothing (the `prudent_current_org() IS NULL` fallback is removed).
**Date:** 2026-12-24 · **Session:** S1/session-5
**Supersedes / amends:** amended in S1/session-7 (an organization's `kind` with uppercase values became `type` with lowercase values, migration `20261227090000_organization_type`; this ADR is updated to the new names, and the decisions are unchanged); amended by ADR-013 (S1/session-6, built: sessions carry no roles, so the `role_mismatch` cross-check below is retired and route roles come from the membership); amends ADR-007 (adds a second, record-level layer under the tenant boundary)
and ADR-013 (the organization comes from the database, never from a token or request field)

## Context

- The assessment has one operator, Prudent, serving several investors and investees (§2, §3D). An
  investor must see only "transactions and reports they have financed"; an investee only its own;
  Prudent everything (§3D, §5). Two investors with separate accounts must be demonstrably isolated
  from each other (§8). [V: `docs/product/ark-assessment.md`]
- ADR-007's tenant boundary cannot express this: Investor A, Investor B and all three investees are
  **in the same tenant** (one Prudent workspace). Tenant RLS lets every one of them read every row.
- Each transaction has one financier in this release (§5 sample data has one investor per
  transaction). [A: co-financing is not in the assessment]

## Decision

**Model.**

- **Tenant** = one Prudent workspace (unchanged from ADR-007).
- **Organization** (`organizations`) has a `type`: `prudent`, `investor` or `investee`.
- **User** (`users`) is keyed by `(tenant_id, external_id)`: the identity provider's id for the person, carried in the
  token's `sub` claim (renamed from `subject` in S1/session-5 for readability).
- **OrganizationMembership** links a user to exactly **one** organization, with a role, a status
  (`active`, `suspended`, `ended`) and an effective window. A CHECK pins the role to the type:
  `prudent_*` roles only in `prudent`, `investor` only in `investor`, `investee` only in `investee`.
- **Transaction** names one investee organization and one financing investor organization. Composite
  foreign keys on `(organization_id, type)` make "an investee recorded as the investor" impossible to
  store. The parties cannot change after creation (trigger), because moving the investor would
  silently move access.
- **TransactionAccessGrant** is the investor's contractual right to see a transaction's records:
  agreement reference, effective window, status, who created it, and who ended it, when and why. It
  is created **in the same database transaction** as the transaction and takes effect at once, not
  at the transaction's start date, so there is no moment when a transaction exists and its financier
  cannot see it.
- **PrincipalRepayment** is an append-only ledger. Outstanding principal is always computed
  (capital deployed − Σ repayments); no running balance is stored.

**Resolution (per request).** The token's `sub` (our `externalId`) → `users` → the single active, in-window membership →
its organization. The organization id, type and role used for every decision come **only** from that
row. No route reads an organization id from a header, query string or body for scoping; request
bodies are `.strict()`, so an unexpected `organizationId` is a 400. The token's roles must include
the membership role (`role_mismatch` otherwise), so a token claiming `prudent_admin` for an investor
user gains nothing.

**Two enforcement layers inside the tenant.**

1. **Service layer (first):** every read is filtered by an explicit SQL predicate per organization
   type (`visibility.ts`), always parenthesised so a caller's appended `AND` cannot be captured. A
   record the caller cannot see is reported as **404**, so its existence does not leak.
2. **Record-level RLS (second):** `withOrganizationTx` sets `app.organization_id` (transaction-local,
   like the tenant). `prudent_current_org_type()` returns the type only for an **active** organization
   in the current tenant. Policies `record_access` on `transactions`, `transaction_access_grants` and
   `principal_repayments` mirror the service rule. **Writes** to all three are allowed only for a
   `prudent` context. With no organization set, these tables return **zero rows**.

**Ending investor access.** Access ends only by `status = 'ended'`, which records who, when and why;
shortening an active grant's window is refused. Ending needs zero outstanding principal and an
`ended_by` user with an active, in-window Prudent membership **in the grant's tenant**. An ended grant
cannot be reopened, and capital cannot then be raised to reopen the obligation it covered. All of this
is enforced by trigger, so it holds for every role, the owner included. An investee therefore cannot
revoke its financier's access while the obligation is open. Since ADR-033 a grant also records how it
ended, and closing the transaction is the normal way access ends: the investor keeps read-only sight.

**Money.** Integer kobo in `bigint` columns, strings of kobo on the wire, `bigint` in TypeScript.
NGN only in this release, so no total adds naira to another currency. Over-repayment is refused by the
service (422, with a clear message) and by a `BEFORE INSERT` trigger that locks the transaction row,
which also serialises concurrent repayments.

## Alternatives

- **One tenant per investor.** Rejected: Prudent would have to join across tenants to see its book,
  which is exactly what ADR-007 forbids, and the same transaction would need copying per investor.
- **Organization id in the token.** Rejected for now: the identity provider is not chosen (ADR-013),
  and a claim cannot be suspended without revoking every token. The database row can. If a provider
  later carries an organization claim, it must be checked against the membership, never trusted alone.
- **Service-layer checks only.** Rejected: one missed `WHERE` would expose another investor's book.
  RLS turns that bug into an empty result.
- **RLS only.** Rejected: an RLS miss surfaces as "no rows", which is hard to tell from "no data";
  the explicit predicate keeps intent readable and testable without a database.
- **Many memberships per user.** Deferred: nothing in the assessment needs it, and it requires the
  caller to choose an organization per request, which reintroduces a client-chosen organization id.

## Consequences

- Easier: adding a resource that belongs to a transaction (monitoring reports, evidence, alerts) is
  "visible iff its transaction is visible", reusing the same predicate and the same RLS shape.
- **Limitation of the RLS layer.** The API itself sets `app.organization_id`, from the membership it
  resolved. RLS therefore defends against **bugs in the API's queries**, not against a compromised
  API process or a stolen `prudent_app` password: whoever controls the connection can set any
  organization. Defending against that needs per-organization database credentials or a signed
  context, which is out of scope.
- The directory tables (`organizations`, `users`, `organization_memberships`) are tenant-scoped for
  **reads**, because membership resolution must read them before an organization is known; the
  service layer limits what is shown (non-Prudent callers see their own organization and their
  counterparties). **Writes** to them need a `prudent` context, so an investor or investee context
  cannot promote its own membership or suspend another organization.
- **Deliberately not built:** organization and user administration endpoints (sample data is seeded
  with `pnpm db:seed`); ending a grant through the API (the rule is enforced in the database; there
  is no route yet); co-financing; multi-currency.

## Verification

- `tests/integration/src/monitoring-domain.int.spec.ts` (23 tests, run as `prudent_app` with no
  `WHERE` clause): per-type visibility, zero rows with no organization, cross-tenant isolation,
  investor and investee writes refused, grant end refused while outstanding (by status, by window,
  as owner), ended is final, over-repayment and concurrent repayment refused, append-only ledger,
  role-fits-type and party-type constraints, directory writes refused outside Prudent, who may end
  access, a re-seed after the ledger moved, and a repayment that genuinely overlaps a held lock.
- `tests/e2e/src/monitoring.e2e.spec.ts` (24 tests against the built API): the assessment's 14 access
  and money cases, including forged organization ids, a missing membership and a suspended membership;
  plus a future-dated transaction visible to its investor, 400 (not 500) for zero or out-of-range money,
  one 201 and one 409 for concurrent creates, and exposure routes checked against the organization type.
- Injection proofs (S1/session-5): with the service predicate replaced by `TRUE`, RLS alone kept all 8
  visibility tests green; with RLS disabled, the service predicate alone kept them green; with both
  removed, 6 failed. Each review fix (migration `20261225120000_review_hardening` and the service
  changes) was reverted in turn and its test seen to fail.
