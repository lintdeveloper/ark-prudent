-- Monitoring reports, their evidence, and returns to draft (ADR-026).
--
-- The rules that matter are enforced here as well as in the MonitoringReport aggregate, so they hold
-- for every writer, the owner role included:
--   * lifecycle: draft -> submitted -> (draft again, on return) -> published -> superseded;
--   * four eyes: whoever publishes a report must not have contributed to it (CHECK);
--   * a published report's content never changes; an amendment is a new revision naming the report
--     it supersedes, with a reason (ISO/IEC 17020 7.4.5);
--   * evidence is append-only and can be added only while its report is a draft;
--   * investors and investees see published and superseded reports only, and only for transactions
--     they can already see (RLS).
-- CreateTable
CREATE TABLE "monitoring_reports" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "transaction_id" UUID NOT NULL,
    "reference" VARCHAR(20) NOT NULL,
    "revision" INTEGER NOT NULL DEFAULT 1,
    "supersedes_report_id" UUID,
    "amendment_reason" TEXT,
    "status" VARCHAR(12) NOT NULL DEFAULT 'draft',
    "period_start" DATE NOT NULL,
    "period_end" DATE NOT NULL,
    "visit_dates" DATE[],
    "site_location" VARCHAR(200) NOT NULL,
    "summary" TEXT NOT NULL,
    "verified_volume" DECIMAL(18,3),
    "findings" JSONB NOT NULL DEFAULT '[]',
    "contributor_user_ids" UUID[],
    "created_by_user_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "submitted_by_user_id" UUID,
    "submitted_at" TIMESTAMPTZ(6),
    "published_by_user_id" UUID,
    "published_at" TIMESTAMPTZ(6),
    "issues_found" BOOLEAN,
    "superseded_at" TIMESTAMPTZ(6),

    CONSTRAINT "monitoring_reports_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "monitoring_evidence" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "report_id" UUID NOT NULL,
    "kind" VARCHAR(20) NOT NULL,
    "file_name" VARCHAR(200) NOT NULL,
    "content_type" VARCHAR(60) NOT NULL,
    "size_bytes" INTEGER NOT NULL,
    "sha256" CHAR(64) NOT NULL,
    "uploaded_by_user_id" UUID NOT NULL,
    "uploaded_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "captured_at" TIMESTAMPTZ(6),
    "captured_at_source" VARCHAR(10),
    "latitude" DECIMAL(9,6),
    "longitude" DECIMAL(9,6),
    "location_source" VARCHAR(10),

    CONSTRAINT "monitoring_evidence_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "monitoring_report_returns" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "report_id" UUID NOT NULL,
    "remarks" TEXT NOT NULL,
    "returned_by_user_id" UUID NOT NULL,
    "returned_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "monitoring_report_returns_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "monitoring_reports_transaction_id_idx" ON "monitoring_reports"("transaction_id");

-- CreateIndex
CREATE UNIQUE INDEX "monitoring_reports_tenant_id_reference_revision_key" ON "monitoring_reports"("tenant_id", "reference", "revision");

-- CreateIndex
CREATE UNIQUE INDEX "monitoring_reports_id_transaction_id_reference_key" ON "monitoring_reports"("id", "transaction_id", "reference");

-- CreateIndex
CREATE UNIQUE INDEX "monitoring_reports_supersedes_report_id_key" ON "monitoring_reports"("supersedes_report_id");

-- CreateIndex
CREATE INDEX "monitoring_evidence_report_id_idx" ON "monitoring_evidence"("report_id");

-- CreateIndex
CREATE INDEX "monitoring_report_returns_report_id_idx" ON "monitoring_report_returns"("report_id");

-- AddForeignKey
ALTER TABLE "monitoring_reports" ADD CONSTRAINT "monitoring_reports_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "monitoring_reports" ADD CONSTRAINT "monitoring_reports_transaction_id_fkey" FOREIGN KEY ("transaction_id") REFERENCES "transactions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "monitoring_reports" ADD CONSTRAINT "monitoring_reports_supersedes_report_id_transaction_id_ref_fkey" FOREIGN KEY ("supersedes_report_id", "transaction_id", "reference") REFERENCES "monitoring_reports"("id", "transaction_id", "reference") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "monitoring_reports" ADD CONSTRAINT "monitoring_reports_created_by_user_id_fkey" FOREIGN KEY ("created_by_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "monitoring_reports" ADD CONSTRAINT "monitoring_reports_submitted_by_user_id_fkey" FOREIGN KEY ("submitted_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "monitoring_reports" ADD CONSTRAINT "monitoring_reports_published_by_user_id_fkey" FOREIGN KEY ("published_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "monitoring_evidence" ADD CONSTRAINT "monitoring_evidence_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "monitoring_evidence" ADD CONSTRAINT "monitoring_evidence_report_id_fkey" FOREIGN KEY ("report_id") REFERENCES "monitoring_reports"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "monitoring_evidence" ADD CONSTRAINT "monitoring_evidence_uploaded_by_user_id_fkey" FOREIGN KEY ("uploaded_by_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "monitoring_report_returns" ADD CONSTRAINT "monitoring_report_returns_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "monitoring_report_returns" ADD CONSTRAINT "monitoring_report_returns_report_id_fkey" FOREIGN KEY ("report_id") REFERENCES "monitoring_reports"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "monitoring_report_returns" ADD CONSTRAINT "monitoring_report_returns_returned_by_user_id_fkey" FOREIGN KEY ("returned_by_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- ------------------------------------------------------------------------------------------
-- Constraints.
-- ------------------------------------------------------------------------------------------
ALTER TABLE "monitoring_reports"
  ADD CONSTRAINT "monitoring_reports_status_check"
    CHECK ("status" IN ('draft', 'submitted', 'published', 'superseded')),
  ADD CONSTRAINT "monitoring_reports_reference_format" CHECK ("reference" ~ '^PMR-[0-9]{4}-[0-9]{4,}$'),
  ADD CONSTRAINT "monitoring_reports_revision_positive" CHECK ("revision" >= 1),
  -- Revision 1 supersedes nothing; every later revision names the report it replaces and says why.
  ADD CONSTRAINT "monitoring_reports_amendment_shape" CHECK (
    ("revision" = 1) = ("supersedes_report_id" IS NULL)
    AND ("supersedes_report_id" IS NULL) = ("amendment_reason" IS NULL)
    AND ("amendment_reason" IS NULL OR length(btrim("amendment_reason")) > 0)),
  ADD CONSTRAINT "monitoring_reports_period" CHECK ("period_end" >= "period_start"),
  ADD CONSTRAINT "monitoring_reports_visit_dates"
    CHECK ("visit_dates" IS NOT NULL AND cardinality("visit_dates") BETWEEN 1 AND 31),
  ADD CONSTRAINT "monitoring_reports_text" CHECK (length(btrim("site_location")) > 0 AND length(btrim("summary")) > 0),
  ADD CONSTRAINT "monitoring_reports_verified_volume" CHECK ("verified_volume" IS NULL OR "verified_volume" >= 0),
  ADD CONSTRAINT "monitoring_reports_findings_array" CHECK (jsonb_typeof("findings") = 'array'),
  ADD CONSTRAINT "monitoring_reports_contributors" CHECK (
    "contributor_user_ids" IS NOT NULL AND "created_by_user_id" = ANY ("contributor_user_ids")),
  -- Each stage's who/when is present exactly when the report has reached that stage.
  ADD CONSTRAINT "monitoring_reports_submitted_fields" CHECK (
    ("submitted_at" IS NULL) = ("submitted_by_user_id" IS NULL)
    AND ("status" = 'draft') = ("submitted_at" IS NULL)),
  ADD CONSTRAINT "monitoring_reports_published_fields" CHECK (
    ("published_at" IS NULL) = ("published_by_user_id" IS NULL)
    AND ("published_at" IS NULL) = ("issues_found" IS NULL)
    AND ("status" IN ('published', 'superseded')) = ("published_at" IS NOT NULL)),
  ADD CONSTRAINT "monitoring_reports_superseded_fields"
    CHECK (("status" = 'superseded') = ("superseded_at" IS NOT NULL)),
  -- Four eyes: the publisher took no part in making the report.
  ADD CONSTRAINT "monitoring_reports_four_eyes" CHECK (
    "published_by_user_id" IS NULL OR NOT ("published_by_user_id" = ANY ("contributor_user_ids")));

ALTER TABLE "monitoring_evidence"
  ADD CONSTRAINT "monitoring_evidence_kind" CHECK ("kind" IN ('document', 'photo', 'inspection_report')),
  ADD CONSTRAINT "monitoring_evidence_content_type"
    CHECK ("content_type" IN ('application/pdf', 'image/jpeg', 'image/png', 'image/webp')),
  ADD CONSTRAINT "monitoring_evidence_size" CHECK ("size_bytes" BETWEEN 1 AND 10485760),
  ADD CONSTRAINT "monitoring_evidence_sha256" CHECK ("sha256" ~ '^[0-9a-f]{64}$'),
  ADD CONSTRAINT "monitoring_evidence_file_name" CHECK (length(btrim("file_name")) > 0),
  -- Capture time and place are optional, but each carries where it came from: the device or a person.
  ADD CONSTRAINT "monitoring_evidence_captured_at" CHECK (
    ("captured_at" IS NULL) = ("captured_at_source" IS NULL)
    AND ("captured_at_source" IS NULL OR "captured_at_source" IN ('device', 'entered'))),
  ADD CONSTRAINT "monitoring_evidence_location" CHECK (
    ("latitude" IS NULL) = ("longitude" IS NULL)
    AND ("latitude" IS NULL) = ("location_source" IS NULL)
    AND ("location_source" IS NULL OR "location_source" IN ('device', 'entered'))
    AND ("latitude" IS NULL OR "latitude" BETWEEN -90 AND 90)
    AND ("longitude" IS NULL OR "longitude" BETWEEN -180 AND 180));

ALTER TABLE "monitoring_report_returns"
  ADD CONSTRAINT "monitoring_report_returns_remarks" CHECK (length(btrim("remarks")) > 0);

-- ------------------------------------------------------------------------------------------
-- Guards. Triggers, so they hold for every writer.
-- ------------------------------------------------------------------------------------------
CREATE FUNCTION prudent_guard_monitoring_report() RETURNS trigger
  LANGUAGE plpgsql
  AS $$
DECLARE
  previous record;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'draft' THEN
      RAISE EXCEPTION 'a monitoring report starts as a draft' USING ERRCODE = 'check_violation';
    END IF;
    PERFORM 1 FROM transactions WHERE id = NEW.transaction_id AND tenant_id = NEW.tenant_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'report refers to a transaction that is not in this tenant'
        USING ERRCODE = 'foreign_key_violation';
    END IF;
    IF NEW.supersedes_report_id IS NOT NULL THEN
      SELECT status, revision INTO previous FROM monitoring_reports
       WHERE id = NEW.supersedes_report_id AND tenant_id = NEW.tenant_id FOR UPDATE;
      IF NOT FOUND OR previous.status <> 'published' THEN
        RAISE EXCEPTION 'only a published report can be amended' USING ERRCODE = 'check_violation';
      END IF;
      IF NEW.revision <> previous.revision + 1 THEN
        RAISE EXCEPTION 'an amendment is the next revision of the report it supersedes'
          USING ERRCODE = 'check_violation';
      END IF;
    END IF;
    RETURN NEW;
  END IF;

  -- UPDATE. Identity and provenance never change.
  IF (NEW.id, NEW.tenant_id, NEW.transaction_id, NEW.reference, NEW.revision, NEW.supersedes_report_id,
      NEW.amendment_reason, NEW.created_by_user_id, NEW.created_at)
     IS DISTINCT FROM
     (OLD.id, OLD.tenant_id, OLD.transaction_id, OLD.reference, OLD.revision, OLD.supersedes_report_id,
      OLD.amendment_reason, OLD.created_by_user_id, OLD.created_at) THEN
    RAISE EXCEPTION 'a monitoring report''s identity and provenance never change'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NOT ((OLD.status, NEW.status) IN (('draft', 'draft'), ('draft', 'submitted'), ('submitted', 'draft'),
                                        ('submitted', 'published'), ('published', 'superseded'))) THEN
    RAISE EXCEPTION 'a monitoring report cannot go from % to %', OLD.status, NEW.status
      USING ERRCODE = 'check_violation';
  END IF;
  -- Content and contributors change only while the report is a draft.
  IF OLD.status <> 'draft' AND
     (NEW.period_start, NEW.period_end, NEW.visit_dates, NEW.site_location, NEW.summary, NEW.verified_volume,
      NEW.findings, NEW.contributor_user_ids)
     IS DISTINCT FROM
     (OLD.period_start, OLD.period_end, OLD.visit_dates, OLD.site_location, OLD.summary, OLD.verified_volume,
      OLD.findings, OLD.contributor_user_ids) THEN
    RAISE EXCEPTION 'a % monitoring report cannot be edited', OLD.status USING ERRCODE = 'insufficient_privilege';
  END IF;
  -- A published report is only ever superseded: its attestation never changes.
  IF OLD.status = 'published' AND
     (NEW.published_by_user_id, NEW.published_at, NEW.issues_found, NEW.submitted_by_user_id, NEW.submitted_at)
     IS DISTINCT FROM
     (OLD.published_by_user_id, OLD.published_at, OLD.issues_found, OLD.submitted_by_user_id, OLD.submitted_at) THEN
    RAISE EXCEPTION 'a published report''s attestation never changes' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER monitoring_reports_guard
  BEFORE INSERT OR UPDATE ON "monitoring_reports"
  FOR EACH ROW EXECUTE FUNCTION prudent_guard_monitoring_report();
CREATE TRIGGER monitoring_reports_no_delete
  BEFORE DELETE ON "monitoring_reports"
  FOR EACH ROW EXECUTE FUNCTION prudent_refuse_ledger_mutation();
CREATE TRIGGER monitoring_reports_no_truncate
  BEFORE TRUNCATE ON "monitoring_reports"
  FOR EACH STATEMENT EXECUTE FUNCTION prudent_refuse_ledger_mutation();

-- Evidence and returns belong to a report in the same tenant. Evidence can be added only to a draft;
-- the report row is locked FOR SHARE, so an upload and a submit on one report are decided in order.
CREATE FUNCTION prudent_guard_report_child() RETURNS trigger
  LANGUAGE plpgsql
  AS $$
DECLARE
  report_status text;
BEGIN
  SELECT status INTO report_status FROM monitoring_reports
   WHERE id = NEW.report_id AND tenant_id = NEW.tenant_id FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION '% refers to a report that is not in this tenant', TG_TABLE_NAME
      USING ERRCODE = 'foreign_key_violation';
  END IF;
  IF TG_TABLE_NAME = 'monitoring_evidence' AND report_status <> 'draft' THEN
    RAISE EXCEPTION 'evidence can be added only to a draft report' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER monitoring_evidence_guard
  BEFORE INSERT ON "monitoring_evidence"
  FOR EACH ROW EXECUTE FUNCTION prudent_guard_report_child();
CREATE TRIGGER monitoring_evidence_append_only
  BEFORE UPDATE OR DELETE ON "monitoring_evidence"
  FOR EACH ROW EXECUTE FUNCTION prudent_refuse_ledger_mutation();
CREATE TRIGGER monitoring_evidence_no_truncate
  BEFORE TRUNCATE ON "monitoring_evidence"
  FOR EACH STATEMENT EXECUTE FUNCTION prudent_refuse_ledger_mutation();

CREATE TRIGGER monitoring_report_returns_guard
  BEFORE INSERT ON "monitoring_report_returns"
  FOR EACH ROW EXECUTE FUNCTION prudent_guard_report_child();
CREATE TRIGGER monitoring_report_returns_append_only
  BEFORE UPDATE OR DELETE ON "monitoring_report_returns"
  FOR EACH ROW EXECUTE FUNCTION prudent_refuse_ledger_mutation();
CREATE TRIGGER monitoring_report_returns_no_truncate
  BEFORE TRUNCATE ON "monitoring_report_returns"
  FOR EACH STATEMENT EXECUTE FUNCTION prudent_refuse_ledger_mutation();

-- ------------------------------------------------------------------------------------------
-- Grants and row-level security. prudent_app never deletes; the worker gets nothing.
-- ------------------------------------------------------------------------------------------
GRANT SELECT, INSERT, UPDATE ON "monitoring_reports" TO prudent_app;
GRANT SELECT, INSERT ON "monitoring_evidence", "monitoring_report_returns" TO prudent_app;

ALTER TABLE "monitoring_reports" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "monitoring_evidence" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "monitoring_report_returns" ENABLE ROW LEVEL SECURITY;

-- Prudent sees every report. Investors and investees see published and superseded reports, and only
-- on transactions they can see (the transactions policy decides that). Drafts and submitted reports
-- are Prudent's working papers: invisible outside Prudent, so unverified findings never leak.
CREATE POLICY record_access ON "monitoring_reports" TO prudent_app
  USING ("tenant_id" = prudent_current_tenant() AND (
    prudent_current_org_type() = 'prudent'
    OR ("status" IN ('published', 'superseded') AND EXISTS (
      SELECT 1 FROM "transactions" t WHERE t."id" = "monitoring_reports"."transaction_id"))))
  WITH CHECK ("tenant_id" = prudent_current_tenant() AND prudent_current_org_type() = 'prudent');

-- Evidence is visible exactly when its report is.
CREATE POLICY record_access ON "monitoring_evidence" TO prudent_app
  USING ("tenant_id" = prudent_current_tenant() AND EXISTS (
    SELECT 1 FROM "monitoring_reports" r WHERE r."id" = "monitoring_evidence"."report_id"))
  WITH CHECK ("tenant_id" = prudent_current_tenant() AND prudent_current_org_type() = 'prudent');

-- A return's remarks are review notes on a draft: Prudent only.
CREATE POLICY record_access ON "monitoring_report_returns" TO prudent_app
  USING ("tenant_id" = prudent_current_tenant() AND prudent_current_org_type() = 'prudent')
  WITH CHECK ("tenant_id" = prudent_current_tenant() AND prudent_current_org_type() = 'prudent');
