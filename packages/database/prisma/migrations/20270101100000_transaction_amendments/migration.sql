-- S1/session-15 (ADR-031): a transaction's terms change only by a recorded correction or amendment.
BEGIN;

CREATE TABLE "transaction_amendments" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "transaction_id" UUID NOT NULL,
    "sequence" INTEGER NOT NULL,
    "kind" VARCHAR(12) NOT NULL,
    "reason" VARCHAR(1000),
    "amendment_reference" VARCHAR(80),
    "effective_date" DATE,
    "changes" JSONB NOT NULL,
    "made_by_user_id" UUID NOT NULL,
    "made_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
    CONSTRAINT "transaction_amendments_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "transaction_amendments_transaction_id_sequence_key"
  ON "transaction_amendments"("transaction_id", "sequence");
CREATE INDEX "transaction_amendments_tenant_id_idx" ON "transaction_amendments"("tenant_id");
ALTER TABLE "transaction_amendments" ADD CONSTRAINT "transaction_amendments_tenant_id_fkey"
  FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "transaction_amendments" ADD CONSTRAINT "transaction_amendments_transaction_id_fkey"
  FOREIGN KEY ("transaction_id") REFERENCES "transactions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "transaction_amendments" ADD CONSTRAINT "transaction_amendments_made_by_user_id_fkey"
  FOREIGN KEY ("made_by_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- A correction fixes a data-entry error and is true from the start: it carries a reason. An
-- amendment records a change the parties agreed: it carries the amendment's reference and the date
-- it takes effect, and may carry a reason.
ALTER TABLE "transaction_amendments"
  ADD CONSTRAINT "transaction_amendments_kind" CHECK ("kind" IN ('correction', 'amendment')),
  ADD CONSTRAINT "transaction_amendments_sequence" CHECK ("sequence" > 0),
  ADD CONSTRAINT "transaction_amendments_basis" CHECK (
    ("kind" = 'correction' AND "reason" IS NOT NULL AND "amendment_reference" IS NULL AND "effective_date" IS NULL)
    OR ("kind" = 'amendment' AND "amendment_reference" IS NOT NULL AND "effective_date" IS NOT NULL)),
  ADD CONSTRAINT "transaction_amendments_reason_not_blank" CHECK ("reason" IS NULL OR length(btrim("reason")) > 0),
  ADD CONSTRAINT "transaction_amendments_reference_not_blank"
    CHECK ("amendment_reference" IS NULL OR length(btrim("amendment_reference")) > 0),
  ADD CONSTRAINT "transaction_amendments_changes" CHECK (jsonb_typeof("changes") = 'object' AND "changes" <> '{}'::jsonb);

-- Numbered 1, 2, 3 per transaction with no gaps, stamped with the database's own clock, and only on
-- a transaction in the writer's tenant.
CREATE FUNCTION prudent_guard_transaction_amendment() RETURNS trigger
  LANGUAGE plpgsql
  AS $$
DECLARE
  owner_tenant uuid;
BEGIN
  SELECT tenant_id INTO owner_tenant FROM transactions WHERE id = NEW.transaction_id;
  IF NOT FOUND OR owner_tenant <> NEW.tenant_id THEN
    RAISE EXCEPTION 'an amendment is recorded on a transaction in its own tenant' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NEW.sequence <> (SELECT COALESCE(MAX(sequence), 0) + 1 FROM transaction_amendments
                       WHERE transaction_id = NEW.transaction_id) THEN
    RAISE EXCEPTION 'amendments are numbered in order without gaps' USING ERRCODE = 'check_violation';
  END IF;
  NEW.made_at := now();
  RETURN NEW;
END
$$;
CREATE TRIGGER transaction_amendments_guard
  BEFORE INSERT ON "transaction_amendments"
  FOR EACH ROW EXECUTE FUNCTION prudent_guard_transaction_amendment();
CREATE TRIGGER transaction_amendments_no_update
  BEFORE UPDATE OR DELETE ON "transaction_amendments"
  FOR EACH ROW EXECUTE FUNCTION prudent_refuse_ledger_mutation();
CREATE TRIGGER transaction_amendments_no_truncate
  BEFORE TRUNCATE ON "transaction_amendments"
  FOR EACH STATEMENT EXECUTE FUNCTION prudent_refuse_ledger_mutation();

-- ------------------------------------------------------------------------------------------
-- What may change on a transaction, and against what it is checked. Keeps every earlier rule.
-- ------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION prudent_guard_transaction_update() RETURNS trigger
  LANGUAGE plpgsql
  AS $$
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
$$;

-- No silent edits: a change to the terms commits only with its correction or amendment, recorded in
-- the same database transaction (now() is the transaction's start time, so it identifies it).
CREATE FUNCTION prudent_require_transaction_amendment() RETURNS trigger
  LANGUAGE plpgsql
  AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM transaction_amendments WHERE transaction_id = NEW.id AND made_at = now()) THEN
    RAISE EXCEPTION 'a change to a transaction''s terms is recorded as a correction or an amendment'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'transactions_change_recorded';
  END IF;
  RETURN NULL;
END
$$;
CREATE CONSTRAINT TRIGGER transactions_change_recorded
  AFTER UPDATE ON "transactions"
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW
  WHEN ((OLD.commodity, OLD.unit, OLD.capital_deployed_kobo, OLD.expected_volume, OLD.procurement_price_kobo,
         OLD.projected_sale_price_kobo, OLD.start_date, OLD.maturity_date, OLD.deviation_threshold_bps)
        IS DISTINCT FROM
        (NEW.commodity, NEW.unit, NEW.capital_deployed_kobo, NEW.expected_volume, NEW.procurement_price_kobo,
         NEW.projected_sale_price_kobo, NEW.start_date, NEW.maturity_date, NEW.deviation_threshold_bps))
  EXECUTE FUNCTION prudent_require_transaction_amendment();

-- ------------------------------------------------------------------------------------------
-- Access: both parties read the history of a transaction they can see; only Prudent writes it.
-- ------------------------------------------------------------------------------------------
GRANT SELECT, INSERT ON "transaction_amendments" TO prudent_app;
ALTER TABLE "transaction_amendments" ENABLE ROW LEVEL SECURITY;
CREATE POLICY record_access ON "transaction_amendments" TO prudent_app
  USING ("tenant_id" = prudent_current_tenant() AND (
    prudent_current_org_type() = 'prudent'
    OR EXISTS (SELECT 1 FROM "transactions" t WHERE t."id" = "transaction_amendments"."transaction_id")))
  WITH CHECK ("tenant_id" = prudent_current_tenant() AND prudent_current_org_type() = 'prudent');

COMMIT;
