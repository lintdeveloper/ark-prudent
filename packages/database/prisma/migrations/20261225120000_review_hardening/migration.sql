-- S1/session-5 review hardening (ADR-023). Additive: replaces policies and function bodies only.
--
-- 1. Directory tables (organizations, users, organization_memberships) were writable from ANY
--    organization's context: an investee could promote its own membership to prudent_admin, or
--    suspend its investor's organization and so blind it. Reads stay tenant-scoped (membership is
--    resolved before an organization is known); writes now need a PRUDENT context.
-- 2. Ending investor access by shortening an ACTIVE grant's window recorded no actor and skipped the
--    Prudent-staff check. A window can now only be extended or left alone while the grant is active;
--    access ends through status = 'ended', which records who, when and why. The staff check now also
--    requires an active, in-window membership in the grant's tenant, held by an active user.
-- 3. Capital could be raised after a grant was ended at zero outstanding, reopening an obligation the
--    investor could no longer see (an ended grant is final and the grant key is unique). Refused.

DROP POLICY tenant_isolation ON "organizations";
DROP POLICY tenant_isolation ON "users";
DROP POLICY tenant_isolation ON "organization_memberships";

CREATE POLICY tenant_read ON "organizations" FOR SELECT TO prudent_app USING ("tenant_id" = prudent_current_tenant());
CREATE POLICY prudent_insert ON "organizations" FOR INSERT TO prudent_app
  WITH CHECK ("tenant_id" = prudent_current_tenant() AND prudent_current_org_kind() = 'PRUDENT');
CREATE POLICY prudent_update ON "organizations" FOR UPDATE TO prudent_app
  USING ("tenant_id" = prudent_current_tenant() AND prudent_current_org_kind() = 'PRUDENT')
  WITH CHECK ("tenant_id" = prudent_current_tenant() AND prudent_current_org_kind() = 'PRUDENT');

CREATE POLICY tenant_read ON "users" FOR SELECT TO prudent_app USING ("tenant_id" = prudent_current_tenant());
CREATE POLICY prudent_insert ON "users" FOR INSERT TO prudent_app
  WITH CHECK ("tenant_id" = prudent_current_tenant() AND prudent_current_org_kind() = 'PRUDENT');
CREATE POLICY prudent_update ON "users" FOR UPDATE TO prudent_app
  USING ("tenant_id" = prudent_current_tenant() AND prudent_current_org_kind() = 'PRUDENT')
  WITH CHECK ("tenant_id" = prudent_current_tenant() AND prudent_current_org_kind() = 'PRUDENT');

CREATE POLICY tenant_read ON "organization_memberships" FOR SELECT TO prudent_app USING ("tenant_id" = prudent_current_tenant());
CREATE POLICY prudent_insert ON "organization_memberships" FOR INSERT TO prudent_app
  WITH CHECK ("tenant_id" = prudent_current_tenant() AND prudent_current_org_kind() = 'PRUDENT');
CREATE POLICY prudent_update ON "organization_memberships" FOR UPDATE TO prudent_app
  USING ("tenant_id" = prudent_current_tenant() AND prudent_current_org_kind() = 'PRUDENT')
  WITH CHECK ("tenant_id" = prudent_current_tenant() AND prudent_current_org_kind() = 'PRUDENT');

CREATE OR REPLACE FUNCTION prudent_guard_access_grant_update() RETURNS trigger
  LANGUAGE plpgsql
  AS $$
DECLARE
  outstanding bigint;
BEGIN
  IF NEW.transaction_id <> OLD.transaction_id OR NEW.investor_org_id <> OLD.investor_org_id
     OR NEW.investee_org_id <> OLD.investee_org_id OR NEW.tenant_id <> OLD.tenant_id
     OR NEW.agreement_reference <> OLD.agreement_reference OR NEW.effective_from <> OLD.effective_from
     OR NEW.created_by_user_id <> OLD.created_by_user_id THEN
    RAISE EXCEPTION 'an access grant''s parties and agreement cannot change'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'access_grants_terms_immutable';
  END IF;
  IF OLD.status = 'ended' THEN
    RAISE EXCEPTION 'an ended access grant cannot change'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'access_grants_ended_is_final';
  END IF;
  IF NEW.status = 'active' AND NEW.effective_to IS NOT NULL
     AND (OLD.effective_to IS NULL OR NEW.effective_to < OLD.effective_to) THEN
    RAISE EXCEPTION 'investor access ends by ending the grant (who, when, why), not by shortening its window'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'access_grants_end_by_status';
  END IF;
  IF NEW.status = 'ended' THEN
    SELECT t.capital_deployed_kobo - COALESCE((SELECT SUM(r.amount_kobo) FROM principal_repayments r
                                                WHERE r.transaction_id = t.id), 0)
      INTO outstanding
      FROM transactions t WHERE t.id = NEW.transaction_id FOR UPDATE;
    IF outstanding IS NULL OR outstanding > 0 THEN
      RAISE EXCEPTION 'investor access cannot end while principal is outstanding'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'access_grants_obligation_open';
    END IF;
    IF NOT EXISTS (
         SELECT 1 FROM organization_memberships m
           JOIN users u ON u.id = m.user_id
           JOIN organizations o ON o.id = m.organization_id
          WHERE m.user_id = NEW.ended_by_user_id AND m.tenant_id = NEW.tenant_id
            AND m.organization_kind = 'PRUDENT' AND m.status = 'active'
            AND m.effective_from <= now() AND (m.effective_to IS NULL OR m.effective_to > now())
            AND u.status = 'active' AND o.status = 'active') THEN
      RAISE EXCEPTION 'only active Prudent staff of this workspace can end investor access'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'access_grants_ended_by_prudent';
    END IF;
  END IF;
  RETURN NEW;
END
$$;

CREATE OR REPLACE FUNCTION prudent_guard_transaction_update() RETURNS trigger
  LANGUAGE plpgsql
  AS $$
DECLARE
  repaid bigint;
BEGIN
  IF NEW.investee_org_id <> OLD.investee_org_id OR NEW.investor_org_id <> OLD.investor_org_id
     OR NEW.tenant_id <> OLD.tenant_id THEN
    RAISE EXCEPTION 'a transaction''s investee, investor and tenant cannot change'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'transactions_parties_immutable';
  END IF;
  IF NEW.capital_deployed_kobo <> OLD.capital_deployed_kobo THEN
    SELECT COALESCE(SUM(amount_kobo), 0) INTO repaid FROM principal_repayments WHERE transaction_id = NEW.id;
    IF NEW.capital_deployed_kobo < repaid THEN
      RAISE EXCEPTION 'capital deployed cannot fall below principal already repaid'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'transactions_capital_covers_repaid';
    END IF;
    IF NEW.capital_deployed_kobo > repaid AND EXISTS (
         SELECT 1 FROM transaction_access_grants g WHERE g.transaction_id = NEW.id AND g.status = 'ended') THEN
      RAISE EXCEPTION 'capital cannot reopen an obligation whose investor access has ended'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'transactions_access_ended';
    END IF;
  END IF;
  RETURN NEW;
END
$$;
