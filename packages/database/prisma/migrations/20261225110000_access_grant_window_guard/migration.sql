-- Close a gap in the access-grant guard (ADR-023): ending investor access by SHORTENING the grant's
-- window (setting effective_to) bypassed the "cannot end while principal is outstanding" rule, which
-- only looked at status. Setting or moving effective_to earlier is now an ending, with the same
-- conditions: no principal outstanding, and only by Prudent staff. Extending a window stays allowed.
-- Additive: replaces the function body; the trigger is unchanged.

CREATE OR REPLACE FUNCTION prudent_guard_access_grant_update() RETURNS trigger
  LANGUAGE plpgsql
  AS $$
DECLARE
  outstanding bigint;
  ending boolean;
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

  ending := NEW.status = 'ended'
         OR (NEW.effective_to IS NOT NULL AND (OLD.effective_to IS NULL OR NEW.effective_to < OLD.effective_to));
  IF ending THEN
    SELECT t.capital_deployed_kobo - COALESCE((SELECT SUM(r.amount_kobo) FROM principal_repayments r
                                                WHERE r.transaction_id = t.id), 0)
      INTO outstanding
      FROM transactions t WHERE t.id = NEW.transaction_id FOR UPDATE;
    IF outstanding IS NULL OR outstanding > 0 THEN
      RAISE EXCEPTION 'investor access cannot end while principal is outstanding'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'access_grants_obligation_open';
    END IF;
    IF NEW.status = 'ended' AND NOT EXISTS (
         SELECT 1 FROM organization_memberships m
          WHERE m.user_id = NEW.ended_by_user_id AND m.organization_kind = 'PRUDENT' AND m.status = 'active') THEN
      RAISE EXCEPTION 'only Prudent staff can end investor access'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'access_grants_ended_by_prudent';
    END IF;
  END IF;
  RETURN NEW;
END
$$;
