-- ADR-033 correction, found in S1/session-18. A closure is refused while work is open, and an open
-- milestone was counted as open work whatever its kind. But procurement and repayment milestones
-- are never stored as achieved (ADR-030): their progress is computed from the published report and
-- the repayment ledger when read, so they stay `open` for good. A transaction with a repayment
-- milestone therefore could not close even when repaid in full and the milestone met, unless
-- someone cancelled a milestone that had in fact been met. Reproduced end to end
-- (repayment-reversal.e2e: repaid in full, milestone met, close -> 409 transaction_open_work).
--
-- Open work is now an open ACTIVITY milestone: the only kind a person confirms or cancels. A
-- computed milestone is a fact about the record, met or missed, and stays readable as such.
-- The function is otherwise unchanged; only the one EXISTS gains `AND kind = 'activity'`.
CREATE OR REPLACE FUNCTION public.prudent_guard_transaction_update()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
DECLARE
  repaid bigint;
  latest date;
  blocking text;
BEGIN
  IF OLD.status = 'closed' THEN
    RAISE EXCEPTION 'a closed transaction never changes'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'transactions_closed_is_final';
  END IF;

  IF NEW.status = 'closed' THEN
    IF (NEW.commodity, NEW.unit, NEW.capital_deployed_kobo, NEW.expected_volume, NEW.procurement_price_kobo,
        NEW.projected_sale_price_kobo, NEW.start_date, NEW.maturity_date, NEW.deviation_threshold_bps,
        NEW.investee_org_id, NEW.investor_org_id, NEW.tenant_id, NEW.reference, NEW.currency)
       IS DISTINCT FROM
       (OLD.commodity, OLD.unit, OLD.capital_deployed_kobo, OLD.expected_volume, OLD.procurement_price_kobo,
        OLD.projected_sale_price_kobo, OLD.start_date, OLD.maturity_date, OLD.deviation_threshold_bps,
        OLD.investee_org_id, OLD.investor_org_id, OLD.tenant_id, OLD.reference, OLD.currency) THEN
      RAISE EXCEPTION 'closing a transaction changes nothing but its status'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'transactions_closure_only';
    END IF;
    IF NEW.closed_at IS DISTINCT FROM now() THEN
      RAISE EXCEPTION 'a transaction is closed at the time of the closing transaction, not backdated'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'transactions_closed_now';
    END IF;
    SELECT COALESCE(SUM(amount_kobo), 0) INTO repaid FROM principal_repayments WHERE transaction_id = NEW.id;
    IF NEW.capital_deployed_kobo > repaid THEN
      RAISE EXCEPTION 'a transaction cannot close while principal of % kobo is outstanding',
        NEW.capital_deployed_kobo - repaid
        USING ERRCODE = 'check_violation', CONSTRAINT = 'transactions_closed_with_outstanding';
    END IF;
    IF EXISTS (SELECT 1 FROM milestones WHERE transaction_id = NEW.id AND status = 'open' AND kind = 'activity')
       OR EXISTS (SELECT 1 FROM monitoring_reports WHERE transaction_id = NEW.id AND status IN ('draft', 'submitted'))
       OR EXISTS (SELECT 1 FROM recommendations WHERE transaction_id = NEW.id AND status = 'open') THEN
      RAISE EXCEPTION 'a transaction cannot close with an open milestone, an unfinished report or an open recommendation'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'transactions_closed_with_open_work';
    END IF;
    IF NOT EXISTS (
         SELECT 1 FROM organization_memberships m
           JOIN users u ON u.id = m.user_id
           JOIN organizations o ON o.id = m.organization_id
          WHERE m.user_id = NEW.closed_by_user_id AND m.tenant_id = NEW.tenant_id
            AND m.organization_type = 'prudent' AND m.status = 'active'
            AND m.effective_from <= now() AND (m.effective_to IS NULL OR m.effective_to > now())
            AND u.status = 'active' AND o.status = 'active') THEN
      RAISE EXCEPTION 'only active Prudent staff of this workspace can close a transaction'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'transactions_closed_by_prudent';
    END IF;
    RETURN NEW;
  END IF;

  IF NEW.investee_org_id <> OLD.investee_org_id OR NEW.investor_org_id <> OLD.investor_org_id
     OR NEW.tenant_id <> OLD.tenant_id THEN
    RAISE EXCEPTION 'a transaction''s investee, investor and tenant cannot change'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'transactions_parties_immutable';
  END IF;
  IF (NEW.id, NEW.reference, NEW.currency, NEW.created_by_user_id, NEW.created_at)
     IS DISTINCT FROM (OLD.id, OLD.reference, OLD.currency, OLD.created_by_user_id, OLD.created_at) THEN
    RAISE EXCEPTION 'a transaction''s reference and currency never change'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'transactions_identity_immutable';
  END IF;

  -- What was financed, and from when, is fixed once the record holds evidence against it.
  IF (NEW.commodity, NEW.unit, NEW.start_date) IS DISTINCT FROM (OLD.commodity, OLD.unit, OLD.start_date)
     AND (EXISTS (SELECT 1 FROM monitoring_reports WHERE transaction_id = NEW.id)
          OR EXISTS (SELECT 1 FROM principal_repayments WHERE transaction_id = NEW.id)) THEN
    RAISE EXCEPTION 'the commodity, unit and start date are fixed once a report or repayment exists'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'transactions_terms_locked';
  END IF;

  IF NEW.start_date > OLD.start_date THEN
    SELECT title INTO blocking FROM milestones
     WHERE transaction_id = NEW.id AND status = 'open' AND due_date < NEW.start_date ORDER BY due_date LIMIT 1;
    IF FOUND THEN
      RAISE EXCEPTION 'milestone "%" is due before the new start date', blocking
        USING ERRCODE = 'check_violation', CONSTRAINT = 'transactions_start_covers_milestones';
    END IF;
  END IF;

  IF NEW.maturity_date < OLD.maturity_date THEN
    SELECT MAX(received_on) INTO latest FROM principal_repayments WHERE transaction_id = NEW.id;
    IF latest > NEW.maturity_date THEN
      RAISE EXCEPTION 'a repayment was received on %, after the new maturity date', latest
        USING ERRCODE = 'check_violation', CONSTRAINT = 'transactions_maturity_covers_repayments';
    END IF;
    SELECT MAX(period_end) INTO latest FROM monitoring_reports WHERE transaction_id = NEW.id;
    IF latest > NEW.maturity_date THEN
      RAISE EXCEPTION 'a monitoring report covers a period ending %, after the new maturity date', latest
        USING ERRCODE = 'check_violation', CONSTRAINT = 'transactions_maturity_covers_reports';
    END IF;
    SELECT title INTO blocking FROM milestones
     WHERE transaction_id = NEW.id AND status = 'open' AND due_date > NEW.maturity_date ORDER BY due_date LIMIT 1;
    IF FOUND THEN
      RAISE EXCEPTION 'milestone "%" is due after the new maturity date', blocking
        USING ERRCODE = 'check_violation', CONSTRAINT = 'transactions_maturity_covers_milestones';
    END IF;
  END IF;

  IF NEW.capital_deployed_kobo <> OLD.capital_deployed_kobo THEN
    SELECT COALESCE(SUM(amount_kobo), 0) INTO repaid FROM principal_repayments WHERE transaction_id = NEW.id;
    IF NEW.capital_deployed_kobo < repaid THEN
      RAISE EXCEPTION 'capital deployed cannot fall below principal already repaid'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'transactions_capital_covers_repaid';
    END IF;
    -- An archived organization owes nothing, for good: capital may not reopen an obligation it is
    -- party to. The parties are locked FOR SHARE so an archive running alongside waits for this
    -- change (and then sees it), and this change waits for an archive (and then sees that).
    IF NEW.capital_deployed_kobo > repaid THEN
      PERFORM 1 FROM organizations WHERE id IN (NEW.investee_org_id, NEW.investor_org_id) FOR SHARE;
      SELECT name INTO blocking FROM organizations
       WHERE id IN (NEW.investee_org_id, NEW.investor_org_id) AND status = 'archived' LIMIT 1;
      IF FOUND THEN
        RAISE EXCEPTION 'capital cannot reopen an obligation of archived organization "%"', blocking
          USING ERRCODE = 'check_violation', CONSTRAINT = 'transactions_archived_party';
      END IF;
    END IF;
    IF NEW.capital_deployed_kobo > repaid AND EXISTS (
         SELECT 1 FROM transaction_access_grants g WHERE g.transaction_id = NEW.id AND g.status = 'ended') THEN
      RAISE EXCEPTION 'capital cannot reopen an obligation whose investor access has ended'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'transactions_access_ended';
    END IF;
    SELECT title INTO blocking FROM milestones
     WHERE transaction_id = NEW.id AND status = 'open' AND target_amount_kobo > NEW.capital_deployed_kobo
     ORDER BY target_amount_kobo DESC LIMIT 1;
    IF FOUND THEN
      RAISE EXCEPTION 'repayment milestone "%" targets more than the new capital', blocking
        USING ERRCODE = 'check_violation', CONSTRAINT = 'transactions_capital_covers_milestones';
    END IF;
  END IF;
  RETURN NEW;
END
$function$

;
