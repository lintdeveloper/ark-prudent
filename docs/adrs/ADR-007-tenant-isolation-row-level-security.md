# ADR-007: Tenant isolation is row-level security, separate roles and a transaction-local tenant

**Status:** Accepted — built in S1/session-1; amended by ADR-023, ADR-036 and ADR-037
**Amended by ADR-036:** a third runtime role, `prudent_auth`, alone may touch the authentication tables; `prudent_app` has no access to them.
**Amended by ADR-037:** when deployed, the migration owner is a non-superuser deployer, not the bootstrap superuser.
**Date:** 2026-12-24 · **Session:** S1/session-1

- **Decision:**
  - The runtime roles `prudent_app` and `prudent_worker` own nothing, cannot run DDL and do not bypass RLS. Migrations run as `prudent_owner`.
  - The tenant is set with `set_config(…, true)` inside `withTenantTx`. A missing tenant means **zero rows**.
  - `TenantScope` is a branded type obtained only from an authenticated actor.
- **Evidence:** 6 isolation tests and 4 grant tests. Disabling RLS fails 4 tests [E].
- **Trade-offs:** Every tenant query runs in a transaction. Superusers still bypass RLS, which is why the runtime roles are not superusers.
- **Amended by ADR-023:** inside a tenant, transactions, access grants and repayments carry a second, record-level RLS layer keyed on `app.organization_id`. The tenant layer described here is unchanged.
