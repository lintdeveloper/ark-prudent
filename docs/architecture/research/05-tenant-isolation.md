# 5. Tenant isolation architecture

**Status:** Proposed. See ADR-004.

## 5.1 Requirement

A governance product whose own isolation rests on "every engineer remembered the `WHERE tenant_id`" is not credible. Application-level filtering alone fails the first time one query forgets its filter, and a single database role for the app, migrations and superuser tasks means nothing below the application can refuse. Prudent builds the database-level backstop, row-level security with unprivileged runtime roles, from the first migration [R].

## 5.2 Layers

| Layer | Mechanism | Fails how |
|---|---|---|
| L1 Edge | The tenant is resolved from the verified credential issuer and client. No request field can select a tenant | 401, uniform |
| L2 Application | Repositories accept only a branded `TenantScope` (tenant and environment). A query cannot be built without one | Compile error |
| L3 Database | RLS on every tenant table. The transaction runner executes `SELECT set_config('app.tenant_id', $1, true), set_config('app.environment', $2, true)` (transaction-local) before any statement. The app role has no `BYPASSRLS` | Zero rows, or an insert refused by `WITH CHECK` |
| L4 Roles | `prudent_owner` owns the schema and runs migrations. `prudent_app` can only SELECT, INSERT and UPDATE what it needs, with no UPDATE/DELETE on append-only tables. `prudent_sealer` reads evidence across tenants for sealing, and only that. `prudent_readonly` serves support tooling, through RLS | Permission denied |
| L5 Cryptographic | Per-tenant evidence chains and per-tenant evidence signing keys. Envelope encryption with AAD = `tenant|purpose|name|key_version` for tenant secrets | Verification fails if rows are moved between tenants |
| L6 Policy | Tier-0 platform guardrails forbid any entity from tenant A appearing in tenant B's entity slice. Tenant policies are compiled per tenant with no shared data | `deny`, reason `cross_tenant_reference` |
| L7 Caching | Every cache key starts with `t:{tenant}:{env}:`, and cached entity slices carry the delegation epoch | Cache miss |
| L8 Async | Jobs and outbox rows carry `tenant_id` and `environment`. The worker re-establishes RLS settings per job from the row, not from job payload trust alone | Zero rows |

## 5.3 Connection pooling and RLS

Session-level settings leak across pooled connections. Prudent therefore uses **only transaction-local `set_config(..., true)`** inside an explicit transaction, for every tenant-scoped statement, reads included. A fitness test fails any query issued outside the runner ([18](18-quality-and-acceptance.md), F-03). With PgBouncer in transaction mode this is safe because the setting dies with the transaction [R]. Any pooler choice must be re-checked against this pattern.

## 5.4 Environments

`sandbox` and `production` are first-class dimensions of every key: policies, delegations, counters, decisions, evidence chains and idempotency keys.
- The environment comes from the stored credential record, not from a prefix the caller could choose [R].
- A dashboard selection is validated against entitlement and returned as a branded value [R].
- Sandbox evidence chains are separate and **marked** in every exported record, so a sandbox bundle can never be presented as production evidence.

## 5.5 Platform operators

Prudent staff access goes through a separate `support` application:
- it uses break-glass sessions, which are themselves governed by Prudent policy (dog-fooding);
- every access is written to the affected tenant's evidence chain as `operator.access`, pseudonymised in tenant-facing views;
- operators cannot read decision inputs unless the tenant has enabled support access for a bounded window.

## 5.6 Data residency (later phase)

A tenant's residency region selects its database cluster and object storage. The design keeps `tenant → cell` routing at the edge so regional cells can be added without a schema change. Single-region is acceptable for the pilot. Whether the pilot needs in-country hosting, as Nigerian payment data rules may require, is an open decision ([20](20-final-review.md)).

## 5.7 Embedding by SaaS vendors (later phase, designed for now)

A SaaS vendor embedding Prudent for *its* customers needs a two-level hierarchy, *partner tenant → customer tenants*, with partner-level guardrails (a tier between 0 and 1) and per-customer approvers and evidence.
- The schema reserves `tenants.parent_tenant_id` (nullable). RLS policies are written against `tenant_id` only, so a child is still a full tenant.
- Partner-level guardrails are a policy tier the child cannot edit.
- This is not built in the first phases. Shipping it is a commercial decision ([20](20-final-review.md)).
