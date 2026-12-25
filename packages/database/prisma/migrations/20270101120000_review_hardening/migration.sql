-- Hardening after the S1/session-15 review (ADR-031).
--
-- 1. Opening a transaction locks both parties FOR SHARE before reading their status. A plain read
--    saw the last committed status, so a transaction opened while the same organization was being
--    archived or suspended passed with "active" and committed after it.
-- 2. Capital may not reopen an obligation of an archived organization. Archiving checked "nothing
--    owed" only at the moment of archiving; a later capital increase could make it owe again.
-- 3. The deferred check that a change of terms is recorded now requires the record to say WHAT
--    changed: one correction or amendment in the same database transaction whose `changes` hold
--    exactly the changed terms, each old and new value as the API writes them. Before, any
--    amendment row satisfied it, so a change could be filed under a record describing another.
BEGIN;

CREATE OR REPLACE FUNCTION prudent_guard_transaction_insert() RETURNS trigger
  LANGUAGE plpgsql
  AS $$
BEGIN
  PERFORM 1 FROM organizations WHERE id IN (NEW.investee_org_id, NEW.investor_org_id) FOR SHARE;
  IF EXISTS (SELECT 1 FROM organizations o
              WHERE o.id IN (NEW.investee_org_id, NEW.investor_org_id) AND o.status <> 'active') THEN
    RAISE EXCEPTION 'a transaction is opened only between active organizations' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;

CREATE OR REPLACE FUNCTION prudent_guard_transaction_update()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
DECLARE
  repaid bigint;
  latest date;
  blocking text;
BEGIN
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
$function$;

CREATE OR REPLACE FUNCTION prudent_require_transaction_amendment() RETURNS trigger
  LANGUAGE plpgsql
  AS $$
DECLARE
  diff jsonb;
BEGIN
  -- Every changed term, old and new, in the API's wire form: money in kobo digits, volume without
  -- trailing zeros, dates as YYYY-MM-DD, everything as text.
  SELECT COALESCE(jsonb_object_agg(k, jsonb_build_object('from', o, 'to', n)), '{}'::jsonb) INTO diff
    FROM (VALUES
      ('commodity', OLD.commodity::text, NEW.commodity::text),
      ('unit', OLD.unit::text, NEW.unit::text),
      ('capitalDeployed', OLD.capital_deployed_kobo::text, NEW.capital_deployed_kobo::text),
      ('expectedVolume', trim_scale(OLD.expected_volume)::text, trim_scale(NEW.expected_volume)::text),
      ('procurementPrice', OLD.procurement_price_kobo::text, NEW.procurement_price_kobo::text),
      ('projectedSalePrice', OLD.projected_sale_price_kobo::text, NEW.projected_sale_price_kobo::text),
      ('startDate', to_char(OLD.start_date, 'YYYY-MM-DD'), to_char(NEW.start_date, 'YYYY-MM-DD')),
      ('maturityDate', to_char(OLD.maturity_date, 'YYYY-MM-DD'), to_char(NEW.maturity_date, 'YYYY-MM-DD')),
      ('deviationThresholdBps', OLD.deviation_threshold_bps::text, NEW.deviation_threshold_bps::text)
    ) AS t(k, o, n)
   WHERE o IS DISTINCT FROM n;
  IF NOT EXISTS (
       SELECT 1 FROM transaction_amendments a
        WHERE a.transaction_id = NEW.id AND a.made_at = now()
          AND (SELECT jsonb_object_agg(key, jsonb_build_object('from', value->>'from', 'to', value->>'to'))
                 FROM jsonb_each(a.changes)) = diff) THEN
    RAISE EXCEPTION 'a change to a transaction''s terms is recorded as a correction or an amendment, naming each changed term with its old and new value'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'transactions_change_recorded';
  END IF;
  RETURN NULL;
END
$$;

COMMIT;
