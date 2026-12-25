-- Session 20 (security checks): three least-privilege defects found by the catalog test
-- `tests/integration/src/security-catalog.int.spec.ts`.

-- 1. The worker could read every tenant's whole audit trail. The policy and grant were made for
--    "evidence sealing (later)", which was never built; nothing in the worker reads audit_events.
--    A worker compromised through the market-data feed it fetches would have held every tenant's
--    history. The worker keeps exactly what it uses: the outbox it relays, its inbox, and prices.
DROP POLICY worker_read ON "audit_events";
REVOKE SELECT ON "audit_events" FROM prudent_worker;

-- 2. prudent_tenant_ids() runs as its owner with `search_path = public`. When pg_temp is not
--    named, PostgreSQL searches the caller's temporary schema FIRST for tables, so a session could
--    create a temporary `tenants` table and have the function read that instead (demonstrated in
--    the test). Name pg_temp last, as every other definer function here already does.
ALTER FUNCTION prudent_tenant_ids() SET search_path = public, pg_temp;

-- 3. A function is executable by PUBLIC unless revoked. A trigger function cannot be called
--    directly, so this one exposed nothing, but the rule "no definer function is executable by
--    PUBLIC" is now tested, and holds without exceptions.
REVOKE EXECUTE ON FUNCTION prudent_guard_same_tenant() FROM PUBLIC;
