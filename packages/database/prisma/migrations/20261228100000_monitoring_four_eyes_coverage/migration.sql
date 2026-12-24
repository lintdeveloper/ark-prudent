-- S1/session-10 review (ADR-026): the database's four-eyes rule covered only the person who drafted
-- a report, because it trusted `contributor_user_ids` as written. These make the database itself
-- keep that list complete, so a writer that bypasses the API still cannot publish work it submitted
-- or evidenced, and a report is superseded only by a published amendment that names it.

-- The submitter is a contributor.
ALTER TABLE "monitoring_reports"
  ADD CONSTRAINT "monitoring_reports_submitter_contributed" CHECK (
    "submitted_by_user_id" IS NULL OR "submitted_by_user_id" = ANY ("contributor_user_ids"));

-- Whoever uploads evidence is already a contributor of its report (the API records them first).
CREATE FUNCTION prudent_guard_evidence_uploader() RETURNS trigger
  LANGUAGE plpgsql
  AS $$
BEGIN
  PERFORM 1 FROM monitoring_reports
    WHERE id = NEW.report_id AND NEW.uploaded_by_user_id = ANY (contributor_user_ids);
  IF NOT FOUND THEN
    RAISE EXCEPTION 'whoever uploads evidence must be recorded as a contributor of the report'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER monitoring_evidence_uploader_contributed
  BEFORE INSERT ON "monitoring_evidence"
  FOR EACH ROW EXECUTE FUNCTION prudent_guard_evidence_uploader();

-- A report is superseded only once a published amendment names it. Named to sort after
-- monitoring_reports_guard, so the lifecycle and immutability checks run first.
CREATE FUNCTION prudent_guard_report_supersede() RETURNS trigger
  LANGUAGE plpgsql
  AS $$
BEGIN
  IF NEW.status = 'superseded' AND OLD.status <> 'superseded' THEN
    PERFORM 1 FROM monitoring_reports
      WHERE supersedes_report_id = NEW.id AND status = 'published';
    IF NOT FOUND THEN
      RAISE EXCEPTION 'a report is superseded only by a published amendment that names it'
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER monitoring_reports_supersede_guard
  BEFORE UPDATE ON "monitoring_reports"
  FOR EACH ROW EXECUTE FUNCTION prudent_guard_report_supersede();
