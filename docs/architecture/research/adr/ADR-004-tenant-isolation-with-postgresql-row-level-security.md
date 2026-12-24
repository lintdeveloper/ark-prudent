# ADR-004: Tenant isolation with PostgreSQL row-level security

**Status:** Proposed. Awaiting approval. Not implemented.
**Date:** 2026-12-24

## Context
Isolating tenants only through application `WHERE` clauses, with one database role for everything, fails the first time a query forgets its filter. A governance product needs a database-level backstop.

## Options considered
(a) Application scoping only. (b) Schema per tenant. (c) Database per tenant. (d) **Shared schema with RLS + separate roles + application scoping.**

## Decision (recommended)
Option (d).
- RLS on every tenant table, keyed on transaction-local `app.tenant_id` and `app.environment`.
- Separate owner, app, sealer and readonly roles; no `BYPASSRLS` for the app role.
- A branded `TenantScope` is required by repositories.
- Tenant-prefixed caches; per-tenant evidence keys; AAD-bound encryption.
- Tenant-to-cell routing reserved for residency.

## Trade-offs
One schema keeps migrations simple. RLS adds per-query overhead (to be measured) and needs pooler discipline: transaction-local settings only.

## Risks
A misused session-level setting under pooling. Mitigated by a fitness test that refuses SQL outside the transaction runner, plus a continuous cross-tenant canary.

## Conditions for reconsideration
A tenant contractually requires physical isolation. Use a dedicated cell (database per tenant) behind the same routing.
