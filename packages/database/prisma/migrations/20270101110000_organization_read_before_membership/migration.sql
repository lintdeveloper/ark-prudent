-- Reading organizations before a membership is resolved (ADR-031, a fix to 20270101090000).
--
-- 20270101090000 narrowed `record_read` to what a member deals with. It forgot the phase BEFORE a
-- member exists: the API resolves the caller's membership in a transaction scoped to the tenant
-- only, joining their membership to its organization, and only then narrows to that organization
-- (MembershipService). With no organization context the narrowed policy showed nothing but Prudent,
-- so every investor and investee member was refused as "not a member" — and an organization with no
-- transaction yet could never be reached at all.
--
-- With no organization context the policy now shows the tenant's organizations, as `tenant_read`
-- did before. That context exists only in the system's own flows that run before or outside a
-- membership — the membership lookup, accepting an invitation, password-reset mail, audit
-- verification — none of which returns organizations to a caller. Every request on behalf of a
-- member runs with its organization set, and so under the narrowed rules.
BEGIN;

DROP POLICY record_read ON "organizations";
CREATE POLICY record_read ON "organizations" FOR SELECT TO prudent_app
  USING ("tenant_id" = prudent_current_tenant() AND (
    prudent_current_org() IS NULL
    OR prudent_current_org_type() = 'prudent'
    OR "type" = 'prudent'
    OR "id" = prudent_current_org()
    OR EXISTS (SELECT 1 FROM "transactions" t
                WHERE t."investee_org_id" = "organizations"."id" OR t."investor_org_id" = "organizations"."id")));

COMMIT;
