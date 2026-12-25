-- S1/session-14 (ADR-030): milestones agreed on a transaction. Tables, keys and indexes are generated
-- from schema.prisma; the rules below the generated part are written by hand.

-- CreateTable
CREATE TABLE "milestones" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "transaction_id" UUID NOT NULL,
    "kind" VARCHAR(12) NOT NULL,
    "title" VARCHAR(160) NOT NULL,
    "description" TEXT,
    "due_date" DATE NOT NULL,
    "target_volume" DECIMAL(18,3),
    "target_amount_kobo" BIGINT,
    "status" VARCHAR(10) NOT NULL DEFAULT 'open',
    "achieved_by_report_id" UUID,
    "achieved_by_user_id" UUID,
    "achieved_at" TIMESTAMPTZ(6),
    "achievement_note" TEXT,
    "cancelled_by_user_id" UUID,
    "cancelled_at" TIMESTAMPTZ(6),
    "cancel_reason" TEXT,
    "created_by_user_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "milestones_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "milestones_transaction_id_due_date_idx" ON "milestones"("transaction_id", "due_date");

-- CreateIndex
CREATE INDEX "milestones_tenant_id_due_date_idx" ON "milestones"("tenant_id", "due_date");

-- AddForeignKey
ALTER TABLE "milestones" ADD CONSTRAINT "milestones_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "milestones" ADD CONSTRAINT "milestones_transaction_id_fkey" FOREIGN KEY ("transaction_id") REFERENCES "transactions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "milestones" ADD CONSTRAINT "milestones_achieved_by_report_id_transaction_id_fkey" FOREIGN KEY ("achieved_by_report_id", "transaction_id") REFERENCES "monitoring_reports"("id", "transaction_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "milestones" ADD CONSTRAINT "milestones_created_by_user_id_fkey" FOREIGN KEY ("created_by_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "milestones" ADD CONSTRAINT "milestones_achieved_by_user_id_fkey" FOREIGN KEY ("achieved_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "milestones" ADD CONSTRAINT "milestones_cancelled_by_user_id_fkey" FOREIGN KEY ("cancelled_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- ------------------------------------------------------------------------------------------
-- Shape: what each kind of milestone carries
-- ------------------------------------------------------------------------------------------
ALTER TABLE "milestones"
  ADD CONSTRAINT "milestones_kind" CHECK ("kind" IN ('procurement', 'repayment', 'activity')),
  ADD CONSTRAINT "milestones_status" CHECK ("status" IN ('open', 'achieved', 'cancelled')),
  ADD CONSTRAINT "milestones_title_not_blank" CHECK (length(btrim("title")) > 0),
  ADD CONSTRAINT "milestones_description_not_blank"
    CHECK ("description" IS NULL OR length(btrim("description")) > 0),
  -- A procurement milestone is a volume, a repayment milestone an amount, an activity neither.
  ADD CONSTRAINT "milestones_target_fits_kind" CHECK (
    ("kind" = 'procurement' AND "target_volume" > 0 AND "target_amount_kobo" IS NULL)
    OR ("kind" = 'repayment' AND "target_amount_kobo" > 0 AND "target_volume" IS NULL)
    OR ("kind" = 'activity' AND "target_volume" IS NULL AND "target_amount_kobo" IS NULL)),
  -- Only an activity is marked achieved, and only by Prudent citing a published report. Volume
  -- and repayment milestones are achieved by verified data, which is derived when read.
  ADD CONSTRAINT "milestones_achieved_fields" CHECK (
    ("status" = 'achieved') = ("achieved_by_report_id" IS NOT NULL)
    AND ("status" = 'achieved') = ("achieved_by_user_id" IS NOT NULL)
    AND ("status" = 'achieved') = ("achieved_at" IS NOT NULL)
    AND ("status" <> 'achieved' OR "kind" = 'activity')),
  ADD CONSTRAINT "milestones_cancelled_fields" CHECK (
    ("status" = 'cancelled') = ("cancelled_at" IS NOT NULL)
    AND ("status" = 'cancelled') = ("cancel_reason" IS NOT NULL)
    AND ("cancel_reason" IS NULL OR length(btrim("cancel_reason")) > 0)),
  ADD CONSTRAINT "milestones_achievement_note_not_blank"
    CHECK ("achievement_note" IS NULL OR length(btrim("achievement_note")) > 0);

-- ------------------------------------------------------------------------------------------
-- Guards (a trigger, so they hold for every writer)
-- ------------------------------------------------------------------------------------------
CREATE FUNCTION prudent_guard_milestone() RETURNS trigger
  LANGUAGE plpgsql
  AS $$
DECLARE
  t RECORD;
BEGIN
  IF TG_OP = 'INSERT' AND NEW.status <> 'open' THEN
    RAISE EXCEPTION 'a milestone is set open' USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'UPDATE' THEN
    IF (NEW.id, NEW.tenant_id, NEW.transaction_id, NEW.kind, NEW.created_by_user_id, NEW.created_at)
       IS DISTINCT FROM
       (OLD.id, OLD.tenant_id, OLD.transaction_id, OLD.kind, OLD.created_by_user_id, OLD.created_at) THEN
      RAISE EXCEPTION 'a milestone''s identity and kind never change' USING ERRCODE = 'insufficient_privilege';
    END IF;
    IF OLD.status <> 'open' THEN
      RAISE EXCEPTION 'an % milestone never changes', OLD.status USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.status = 'achieved' THEN
      PERFORM 1 FROM monitoring_reports
        WHERE id = NEW.achieved_by_report_id AND transaction_id = NEW.transaction_id AND status = 'published';
      IF NOT FOUND THEN
        RAISE EXCEPTION 'a milestone is achieved only by a published report on its transaction'
          USING ERRCODE = 'check_violation';
      END IF;
    END IF;
  END IF;

  -- Due within the transaction's term, and a repayment target no larger than the capital deployed.
  SELECT start_date, maturity_date, capital_deployed_kobo INTO t FROM transactions WHERE id = NEW.transaction_id;
  IF NEW.due_date < t.start_date OR NEW.due_date > t.maturity_date THEN
    RAISE EXCEPTION 'a milestone is due between the transaction''s start and maturity dates'
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.target_amount_kobo > t.capital_deployed_kobo THEN
    RAISE EXCEPTION 'a repayment milestone cannot exceed the capital deployed' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER milestones_guard
  BEFORE INSERT OR UPDATE ON "milestones"
  FOR EACH ROW EXECUTE FUNCTION prudent_guard_milestone();
CREATE TRIGGER milestones_no_delete
  BEFORE DELETE ON "milestones"
  FOR EACH ROW EXECUTE FUNCTION prudent_refuse_ledger_mutation();
CREATE TRIGGER milestones_no_truncate
  BEFORE TRUNCATE ON "milestones"
  FOR EACH STATEMENT EXECUTE FUNCTION prudent_refuse_ledger_mutation();

-- ------------------------------------------------------------------------------------------
-- Access
-- ------------------------------------------------------------------------------------------
GRANT SELECT, INSERT, UPDATE ON "milestones" TO prudent_app;
ALTER TABLE "milestones" ENABLE ROW LEVEL SECURITY;

-- Milestones are agreed terms, so both parties to the transaction see them (the transactions policy
-- decides who that is). Only Prudent sets, changes, confirms or cancels them.
CREATE POLICY record_access ON "milestones" TO prudent_app
  USING ("tenant_id" = prudent_current_tenant() AND (
    prudent_current_org_type() = 'prudent'
    OR EXISTS (SELECT 1 FROM "transactions" t WHERE t."id" = "milestones"."transaction_id")))
  WITH CHECK ("tenant_id" = prudent_current_tenant() AND prudent_current_org_type() = 'prudent');
