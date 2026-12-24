# ADR-007: Tenant isolation is row-level security, separate roles and a transaction-local tenant

**Status:** Proposed — built in S1/session-1, awaiting owner acceptance
**Date:** 2026-12-24 · **Session:** S1/session-1

- **Decision:**
  - The runtime roles `prudent_app` and `prudent_worker` own nothing, cannot run DDL and do not bypass RLS. Migrations run as `prudent_owner`.
  - The tenant is set with `set_config(…, true)` inside `withTenantTx`. A missing tenant means **zero rows**.
  - `TenantScope` is a branded type obtained only from an authenticated actor.
- **Evidence:** 6 isolation tests and 4 grant tests. Disabling RLS fails 4 tests [E].
- **Trade-offs:** Every tenant query runs in a transaction. Superusers still bypass RLS, which is why the runtime roles are not superusers.
