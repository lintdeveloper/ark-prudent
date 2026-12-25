-- S1/session-14 (ADR-030), from the session's independent review. One transaction (see the
-- previous migration for why).
BEGIN;

-- The guard read the transaction and compared against it, but a transaction it could not see
-- (another tenant's, hidden by RLS) gave NULLs, and a comparison with NULL never raised: a
-- milestone could be filed against another tenant's transaction with any date and any amount.
-- It now refuses a transaction it cannot find or that belongs to another tenant. The term is
-- checked when the term-bound fields are set or change, so a milestone made out of term by a
-- later change to the transaction can still be cancelled or revised. The cited report is locked
-- FOR SHARE, so an amendment cannot supersede it between the check and the commit.
CREATE OR REPLACE FUNCTION prudent_guard_milestone() RETURNS trigger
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
        WHERE id = NEW.achieved_by_report_id AND transaction_id = NEW.transaction_id AND status = 'published'
        FOR SHARE;
      IF NOT FOUND THEN
        RAISE EXCEPTION 'a milestone is achieved only by a published report on its transaction'
          USING ERRCODE = 'check_violation';
      END IF;
    END IF;
  END IF;

  IF TG_OP = 'INSERT'
     OR (NEW.due_date, NEW.target_amount_kobo) IS DISTINCT FROM (OLD.due_date, OLD.target_amount_kobo) THEN
    SELECT tenant_id, start_date, maturity_date, capital_deployed_kobo INTO t
      FROM transactions WHERE id = NEW.transaction_id;
    IF NOT FOUND OR t.tenant_id <> NEW.tenant_id THEN
      RAISE EXCEPTION 'a milestone is set on a transaction in its own tenant' USING ERRCODE = 'insufficient_privilege';
    END IF;
    IF NEW.due_date < t.start_date OR NEW.due_date > t.maturity_date THEN
      RAISE EXCEPTION 'a milestone is due between the transaction''s start and maturity dates'
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.target_amount_kobo > t.capital_deployed_kobo THEN
      RAISE EXCEPTION 'a repayment milestone cannot exceed the capital deployed' USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END
$$;

-- Who confirmed or cancelled a milestone is part of the record: the CHECKs require it, so
-- SET NULL on a user's deletion could only ever fail. Say so: RESTRICT.
ALTER TABLE "milestones" DROP CONSTRAINT "milestones_achieved_by_user_id_fkey";
ALTER TABLE "milestones" ADD CONSTRAINT "milestones_achieved_by_user_id_fkey" FOREIGN KEY ("achieved_by_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "milestones" DROP CONSTRAINT "milestones_cancelled_by_user_id_fkey";
ALTER TABLE "milestones" ADD CONSTRAINT "milestones_cancelled_by_user_id_fkey" FOREIGN KEY ("cancelled_by_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- The canceller goes with a cancellation, and a note with an achievement, and nowhere else.
ALTER TABLE "milestones"
  ADD CONSTRAINT "milestones_cancelled_by" CHECK (("status" = 'cancelled') = ("cancelled_by_user_id" IS NOT NULL)),
  ADD CONSTRAINT "milestones_note_only_when_achieved" CHECK ("achievement_note" IS NULL OR "status" = 'achieved');

COMMIT;
