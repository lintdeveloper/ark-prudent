-- Transaction closure and historical investor access (ADR-033).
--
-- A transaction closes once its principal is repaid and nothing is left open on it. Closing ends
-- the financing investor's access grant in the same database transaction, marked as ended BY the
-- closure; that investor keeps read-only sight of the closed transaction's history. A grant ended
-- any other way still removes sight, as before. A closed transaction, and every record under it,
-- is final.

-- 0. Pre-flight. Until now no API route closed a transaction, so a closed row could only have been
--    written by hand, with no record of who closed it, when or why, and possibly with principal
--    outstanding. This migration cannot invent that record, so it refuses to guess.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM transactions WHERE status = 'closed') THEN
    RAISE EXCEPTION 'transactions are marked closed without a closure record (%). Reopen them with UPDATE transactions SET status = ''active'' WHERE status = ''closed'', then close them through POST /v1/transactions/:id/close once this migration is applied.',
      (SELECT string_agg(reference, ', ') FROM (SELECT reference FROM transactions WHERE status = 'closed' ORDER BY reference LIMIT 5) s);
  END IF;
END $$;

-- 1. The closure record.
ALTER TABLE "transactions"
  ADD COLUMN "closed_at" TIMESTAMPTZ(6),
  ADD COLUMN "closed_by_user_id" UUID,
  ADD COLUMN "closure_reason" VARCHAR(500);
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_closed_by_user_id_fkey"
  FOREIGN KEY ("closed_by_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
-- NULL-safe: a CHECK that evaluates to NULL passes, so every term is forced to true or false.
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_closure_recorded" CHECK (
  ("status" = 'active' AND "closed_at" IS NULL AND "closed_by_user_id" IS NULL AND "closure_reason" IS NULL)
  OR ("status" = 'closed' AND "closed_at" IS NOT NULL AND "closed_by_user_id" IS NOT NULL
      AND coalesce(length(btrim("closure_reason")), 0) BETWEEN 1 AND 500));

-- 2. How a grant ended: by the transaction's closure (history stays readable) or otherwise.
ALTER TABLE "transaction_access_grants" ADD COLUMN "end_kind" VARCHAR(20);
-- Grants already ended were ended by hand, never by a closure. "Ended is final" refuses the update,
-- so the guard is lifted for this one statement.
ALTER TABLE "transaction_access_grants" DISABLE TRIGGER "transaction_access_grants_guard_update";
UPDATE "transaction_access_grants" SET "end_kind" = 'access_ended' WHERE "status" = 'ended';
ALTER TABLE "transaction_access_grants" ENABLE TRIGGER "transaction_access_grants_guard_update";
ALTER TABLE "transaction_access_grants" ADD CONSTRAINT "transaction_access_grants_end_kind" CHECK (
  ("status" = 'active' AND "end_kind" IS NULL)
  OR ("status" = 'ended' AND "end_kind" IS NOT NULL AND "end_kind" IN ('access_ended', 'transaction_closed')));

-- 3. The grant guard: as before, plus "ended by the closure" only when the transaction IS closed.
CREATE OR REPLACE FUNCTION public.prudent_guard_access_grant_update()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
DECLARE
  outstanding bigint;
  tx_status text;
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
                                                WHERE r.transaction_id = t.id), 0), t.status
      INTO outstanding, tx_status
      FROM transactions t WHERE t.id = NEW.transaction_id FOR UPDATE;
    IF outstanding IS NULL OR outstanding > 0 THEN
      RAISE EXCEPTION 'investor access cannot end while principal is outstanding'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'access_grants_obligation_open';
    END IF;
    IF NEW.end_kind = 'transaction_closed' AND tx_status <> 'closed' THEN
      RAISE EXCEPTION 'a grant is ended by the transaction''s closure only when the transaction is closed'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'access_grants_closure_kind';
    END IF;
    IF NOT EXISTS (
         SELECT 1 FROM organization_memberships m
           JOIN users u ON u.id = m.user_id
           JOIN organizations o ON o.id = m.organization_id
          WHERE m.user_id = NEW.ended_by_user_id AND m.tenant_id = NEW.tenant_id
            AND m.organization_type = 'prudent' AND m.status = 'active'
            AND m.effective_from <= now() AND (m.effective_to IS NULL OR m.effective_to > now())
            AND u.status = 'active' AND o.status = 'active') THEN
      RAISE EXCEPTION 'only active Prudent staff of this workspace can end investor access'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'access_grants_ended_by_prudent';
    END IF;
  END IF;
  RETURN NEW;
END
$function$;

-- 4. The transaction guard: as before (20270101120000), plus closure. Closed is final; closing
--    changes nothing but the status and its record, needs the principal repaid and nothing left
--    open, is stamped with the database's own time, and is done by active Prudent staff.
CREATE OR REPLACE FUNCTION prudent_guard_transaction_update()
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
    IF EXISTS (SELECT 1 FROM milestones WHERE transaction_id = NEW.id AND status = 'open')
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
$function$;

-- 5. Closing ends the investor's access in the SAME database transaction: checked at commit, so a
--    closure that did not end the grant (by the closure) never becomes visible.
CREATE FUNCTION prudent_require_closure_ends_access() RETURNS trigger
  LANGUAGE plpgsql
  AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM transaction_access_grants WHERE transaction_id = NEW.id AND status = 'active')
     OR NOT EXISTS (SELECT 1 FROM transaction_access_grants
                     WHERE transaction_id = NEW.id AND status = 'ended' AND end_kind = 'transaction_closed') THEN
    RAISE EXCEPTION 'closing a transaction ends its investor access in the same transaction'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'transactions_closure_ends_access';
  END IF;
  RETURN NULL;
END
$$;
CREATE CONSTRAINT TRIGGER transactions_closure_ends_access
  AFTER UPDATE ON "transactions"
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW
  WHEN (OLD.status = 'active' AND NEW.status = 'closed')
  EXECUTE FUNCTION prudent_require_closure_ends_access();

-- 6. Nothing is written under a closed transaction, by any role. The transaction row is locked
--    FOR SHARE, so a write running alongside a closure waits for it (and then sees it closed), and
--    a closure waits for the write (and then counts it). Staff may still acknowledge or resolve an
--    alert left on a closed transaction; nothing else changes.
CREATE FUNCTION prudent_refuse_under_closed_transaction() RETURNS trigger
  LANGUAGE plpgsql
  AS $$
DECLARE
  tid uuid;
  st text;
BEGIN
  IF TG_TABLE_NAME IN ('monitoring_evidence', 'monitoring_report_returns') THEN
    SELECT transaction_id INTO tid FROM monitoring_reports WHERE id = NEW.report_id;
  ELSE
    tid := NEW.transaction_id;
  END IF;
  SELECT status INTO st FROM transactions WHERE id = tid FOR SHARE;
  IF st = 'closed' THEN
    IF TG_TABLE_NAME = 'risk_alerts' AND TG_OP = 'UPDATE'
       AND NEW.status IN ('acknowledged', 'resolved') AND NEW.status IS DISTINCT FROM OLD.status THEN
      RETURN NEW;
    END IF;
    RAISE EXCEPTION '% of % refused: the transaction is closed, and its records are final', TG_OP, TG_TABLE_NAME
      USING ERRCODE = 'check_violation', CONSTRAINT = 'transaction_closed';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER principal_repayments_not_closed BEFORE INSERT ON "principal_repayments"
  FOR EACH ROW EXECUTE FUNCTION prudent_refuse_under_closed_transaction();
CREATE TRIGGER transaction_amendments_not_closed BEFORE INSERT ON "transaction_amendments"
  FOR EACH ROW EXECUTE FUNCTION prudent_refuse_under_closed_transaction();
CREATE TRIGGER milestones_not_closed BEFORE INSERT OR UPDATE ON "milestones"
  FOR EACH ROW EXECUTE FUNCTION prudent_refuse_under_closed_transaction();
CREATE TRIGGER monitoring_reports_not_closed BEFORE INSERT OR UPDATE ON "monitoring_reports"
  FOR EACH ROW EXECUTE FUNCTION prudent_refuse_under_closed_transaction();
CREATE TRIGGER monitoring_evidence_not_closed BEFORE INSERT ON "monitoring_evidence"
  FOR EACH ROW EXECUTE FUNCTION prudent_refuse_under_closed_transaction();
CREATE TRIGGER monitoring_report_returns_not_closed BEFORE INSERT ON "monitoring_report_returns"
  FOR EACH ROW EXECUTE FUNCTION prudent_refuse_under_closed_transaction();
CREATE TRIGGER recommendations_not_closed BEFORE INSERT OR UPDATE ON "recommendations"
  FOR EACH ROW EXECUTE FUNCTION prudent_refuse_under_closed_transaction();
CREATE TRIGGER risk_alerts_not_closed BEFORE INSERT OR UPDATE ON "risk_alerts"
  FOR EACH ROW EXECUTE FUNCTION prudent_refuse_under_closed_transaction();
CREATE TRIGGER risk_alert_observations_not_closed BEFORE INSERT ON "risk_alert_observations"
  FOR EACH ROW EXECUTE FUNCTION prudent_refuse_under_closed_transaction();

-- 7. Historical access. An investor sees a transaction while it holds an active, in-window grant
--    (unchanged), OR once the transaction is CLOSED and its own grant was ended BY that closure.
--    Every child table's policy delegates to this one, so reports, evidence, repayments, alerts,
--    recommendations, milestones and the activity history follow. Writes stay Prudent-only (the
--    WITH CHECKs are unchanged) and the closed-transaction triggers above refuse even Prudent.
ALTER POLICY record_access ON transactions
  USING (((tenant_id = prudent_current_tenant()) AND ((prudent_current_org_type() = 'prudent'::text)
    OR ((investee_org_id = prudent_current_org()) AND (prudent_current_org_type() = 'investee'::text))
    OR ((prudent_current_org_type() = 'investor'::text) AND (EXISTS ( SELECT 1
       FROM transaction_access_grants g
      WHERE ((g.transaction_id = transactions.id) AND (g.investor_org_id = prudent_current_org())
        AND ((g.status)::text = 'active'::text) AND (g.effective_from <= now())
        AND ((g.effective_to IS NULL) OR (g.effective_to > now()))))))
    OR ((prudent_current_org_type() = 'investor'::text) AND ((status)::text = 'closed'::text) AND (EXISTS ( SELECT 1
       FROM transaction_access_grants g
      WHERE ((g.transaction_id = transactions.id) AND (g.investor_org_id = prudent_current_org())
        AND ((g.status)::text = 'ended'::text) AND ((g.end_kind)::text = 'transaction_closed'::text))))))));

-- 8. The parties' activity history includes the closure and the end of access.
ALTER POLICY "audit_read" ON audit_events
  USING (
    tenant_id = prudent_current_tenant()
    AND (
      prudent_current_org() IS NULL
      OR prudent_current_org_type() = 'prudent'
      OR (
        event_type IN (
          'transaction.created', 'transaction.amended', 'transaction.closed', 'access_grant.ended',
          'repayment.recorded',
          'milestone.set', 'milestone.revised', 'milestone.achieved', 'milestone.cancelled',
          'monitoring_report.published', 'monitoring_report.superseded',
          'alert.raised', 'alert.observed', 'alert.acknowledged', 'alert.cleared', 'alert.reopened', 'alert.resolved',
          'recommendation.recorded', 'recommendation.answered', 'recommendation.closed'
        )
        -- The transactions policy decides which transactions the party can see.
        AND EXISTS (SELECT 1 FROM transactions t WHERE t.id::text = audit_events.payload ->> 'transactionId')
      )
    )
  );
