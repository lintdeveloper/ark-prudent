-- S1/session-14 (ADR-030): a CHECK that evaluates to NULL passes. `target_volume > 0` is NULL when
-- the volume is missing, so the original constraint let a procurement milestone in with no volume
-- (and a repayment milestone with no amount). The integration suite found it; this closes it.
--
-- One transaction: Prisma does not wrap a migration in one, and a DROP that commits before its
-- ADD fails would leave the table with no shape rule at all (this happened once, locally).
BEGIN;

-- Pre-flight: a milestone without its target cannot be repaired here (nobody can say what the
-- target was), so the deploy stops and says so instead of failing on the constraint.
DO $$
DECLARE n integer;
BEGIN
  SELECT count(*) INTO n FROM "milestones"
   WHERE ("kind" = 'procurement' AND "target_volume" IS NULL) OR ("kind" = 'repayment' AND "target_amount_kobo" IS NULL);
  IF n > 0 THEN
    RAISE EXCEPTION '% milestone(s) have no target. Set each one''s target volume or amount (or cancel it with a reason) before deploying.', n
      USING ERRCODE = 'check_violation';
  END IF;
END
$$;

ALTER TABLE "milestones" DROP CONSTRAINT "milestones_target_fits_kind";
ALTER TABLE "milestones" ADD CONSTRAINT "milestones_target_fits_kind" CHECK (
  ("kind" = 'procurement' AND "target_volume" IS NOT NULL AND "target_volume" > 0 AND "target_amount_kobo" IS NULL)
  OR ("kind" = 'repayment' AND "target_amount_kobo" IS NOT NULL AND "target_amount_kobo" > 0 AND "target_volume" IS NULL)
  OR ("kind" = 'activity' AND "target_volume" IS NULL AND "target_amount_kobo" IS NULL));

COMMIT;
