-- S1/session-11 (ADR-027): risk alerts raised from published monitoring reports, their per-report
-- observations, and Prudent's recommendations. Tables, keys and indexes are generated from
-- schema.prisma; the rules below the generated part are written by hand.


-- CreateTable
CREATE TABLE "risk_alerts" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "transaction_id" UUID NOT NULL,
    "rule" VARCHAR(40) NOT NULL,
    "status" VARCHAR(12) NOT NULL DEFAULT 'open',
    "severity" VARCHAR(8) NOT NULL,
    "threshold_bps" INTEGER NOT NULL,
    "raised_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "raised_by_report_id" UUID NOT NULL,
    "acknowledged_by_user_id" UUID,
    "acknowledged_at" TIMESTAMPTZ(6),
    "acknowledged_note" TEXT,
    "cleared_at" TIMESTAMPTZ(6),
    "cleared_by_report_id" UUID,
    "resolved_by_user_id" UUID,
    "resolved_at" TIMESTAMPTZ(6),
    "resolution_reason" TEXT,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "risk_alerts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "risk_alert_observations" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "alert_id" UUID NOT NULL,
    "transaction_id" UUID NOT NULL,
    "report_id" UUID NOT NULL,
    "expected_volume" DECIMAL(18,3) NOT NULL,
    "verified_volume" DECIMAL(18,3) NOT NULL,
    "deviation_bps" INTEGER NOT NULL,
    "threshold_bps" INTEGER NOT NULL,
    "severity" VARCHAR(8),
    "observed_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "risk_alert_observations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "recommendations" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "transaction_id" UUID NOT NULL,
    "alert_id" UUID,
    "title" VARCHAR(200) NOT NULL,
    "action" TEXT NOT NULL,
    "priority" VARCHAR(8) NOT NULL,
    "responsible_party" VARCHAR(10) NOT NULL,
    "due_date" DATE,
    "status" VARCHAR(10) NOT NULL DEFAULT 'open',
    "created_by_user_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "investee_response" TEXT,
    "responded_by_user_id" UUID,
    "responded_at" TIMESTAMPTZ(6),
    "closed_by_user_id" UUID,
    "closed_at" TIMESTAMPTZ(6),
    "closure_note" TEXT,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "recommendations_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "risk_alerts_transaction_id_idx" ON "risk_alerts"("transaction_id");

-- CreateIndex
CREATE UNIQUE INDEX "risk_alerts_id_transaction_id_key" ON "risk_alerts"("id", "transaction_id");

-- CreateIndex
CREATE UNIQUE INDEX "risk_alert_observations_alert_id_report_id_key" ON "risk_alert_observations"("alert_id", "report_id");

-- CreateIndex
CREATE INDEX "recommendations_transaction_id_idx" ON "recommendations"("transaction_id");

-- CreateIndex
CREATE UNIQUE INDEX "monitoring_reports_id_transaction_id_key" ON "monitoring_reports"("id", "transaction_id");

-- AddForeignKey
ALTER TABLE "risk_alerts" ADD CONSTRAINT "risk_alerts_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "risk_alerts" ADD CONSTRAINT "risk_alerts_transaction_id_fkey" FOREIGN KEY ("transaction_id") REFERENCES "transactions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "risk_alerts" ADD CONSTRAINT "risk_alerts_raised_by_report_id_transaction_id_fkey" FOREIGN KEY ("raised_by_report_id", "transaction_id") REFERENCES "monitoring_reports"("id", "transaction_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "risk_alerts" ADD CONSTRAINT "risk_alerts_cleared_by_report_id_transaction_id_fkey" FOREIGN KEY ("cleared_by_report_id", "transaction_id") REFERENCES "monitoring_reports"("id", "transaction_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "risk_alerts" ADD CONSTRAINT "risk_alerts_acknowledged_by_user_id_fkey" FOREIGN KEY ("acknowledged_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "risk_alerts" ADD CONSTRAINT "risk_alerts_resolved_by_user_id_fkey" FOREIGN KEY ("resolved_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "risk_alert_observations" ADD CONSTRAINT "risk_alert_observations_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "risk_alert_observations" ADD CONSTRAINT "risk_alert_observations_transaction_id_fkey" FOREIGN KEY ("transaction_id") REFERENCES "transactions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "risk_alert_observations" ADD CONSTRAINT "risk_alert_observations_alert_id_transaction_id_fkey" FOREIGN KEY ("alert_id", "transaction_id") REFERENCES "risk_alerts"("id", "transaction_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "risk_alert_observations" ADD CONSTRAINT "risk_alert_observations_report_id_transaction_id_fkey" FOREIGN KEY ("report_id", "transaction_id") REFERENCES "monitoring_reports"("id", "transaction_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "recommendations" ADD CONSTRAINT "recommendations_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "recommendations" ADD CONSTRAINT "recommendations_transaction_id_fkey" FOREIGN KEY ("transaction_id") REFERENCES "transactions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "recommendations" ADD CONSTRAINT "recommendations_alert_id_transaction_id_fkey" FOREIGN KEY ("alert_id", "transaction_id") REFERENCES "risk_alerts"("id", "transaction_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "recommendations" ADD CONSTRAINT "recommendations_created_by_user_id_fkey" FOREIGN KEY ("created_by_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "recommendations" ADD CONSTRAINT "recommendations_responded_by_user_id_fkey" FOREIGN KEY ("responded_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "recommendations" ADD CONSTRAINT "recommendations_closed_by_user_id_fkey" FOREIGN KEY ("closed_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- ------------------------------------------------------------------------------------------
-- Shape
-- ------------------------------------------------------------------------------------------
ALTER TABLE "risk_alerts"
  ADD CONSTRAINT "risk_alerts_rule" CHECK ("rule" IN ('procurement_shortfall')),
  ADD CONSTRAINT "risk_alerts_status" CHECK ("status" IN ('open', 'acknowledged', 'cleared', 'resolved')),
  ADD CONSTRAINT "risk_alerts_severity" CHECK ("severity" IN ('medium', 'high')),
  ADD CONSTRAINT "risk_alerts_threshold" CHECK ("threshold_bps" BETWEEN 0 AND 10000),
  ADD CONSTRAINT "risk_alerts_acknowledged_fields" CHECK (
    ("acknowledged_at" IS NULL) = ("acknowledged_by_user_id" IS NULL)
    AND ("acknowledged_note" IS NULL OR "acknowledged_at" IS NOT NULL)
    AND ("status" <> 'acknowledged' OR "acknowledged_at" IS NOT NULL)),
  -- Cleared fields describe the CURRENT clearing; a renewed breach empties them (the observation
  -- rows keep the history).
  ADD CONSTRAINT "risk_alerts_cleared_fields" CHECK (
    ("cleared_at" IS NULL) = ("cleared_by_report_id" IS NULL)
    AND ("status" = 'cleared') = ("cleared_at" IS NOT NULL)),
  -- Only a person resolves an alert, and says why.
  ADD CONSTRAINT "risk_alerts_resolved_fields" CHECK (
    ("status" = 'resolved') = ("resolved_at" IS NOT NULL)
    AND ("resolved_at" IS NULL) = ("resolved_by_user_id" IS NULL)
    AND ("resolved_at" IS NULL) = ("resolution_reason" IS NULL)
    AND ("resolution_reason" IS NULL OR length(btrim("resolution_reason")) > 0));

-- At most one unresolved alert per transaction and rule (the dedup key). A resolved alert never
-- reopens; a later breach raises a new one.
CREATE UNIQUE INDEX "risk_alerts_one_unresolved" ON "risk_alerts" ("transaction_id", "rule")
  WHERE "status" <> 'resolved';

ALTER TABLE "risk_alert_observations"
  ADD CONSTRAINT "risk_alert_observations_volumes" CHECK ("expected_volume" > 0 AND "verified_volume" >= 0),
  ADD CONSTRAINT "risk_alert_observations_threshold" CHECK ("threshold_bps" BETWEEN 0 AND 10000),
  -- NULL severity: the report was within the threshold (the observation that cleared the alert).
  ADD CONSTRAINT "risk_alert_observations_severity" CHECK ("severity" IS NULL OR "severity" IN ('medium', 'high'));

ALTER TABLE "recommendations"
  ADD CONSTRAINT "recommendations_priority" CHECK ("priority" IN ('low', 'medium', 'high')),
  ADD CONSTRAINT "recommendations_responsible_party" CHECK ("responsible_party" IN ('investee', 'investor', 'prudent')),
  ADD CONSTRAINT "recommendations_status" CHECK ("status" IN ('open', 'done', 'withdrawn')),
  ADD CONSTRAINT "recommendations_text" CHECK (length(btrim("title")) > 0 AND length(btrim("action")) > 0),
  -- GIAS 15.1: who is responsible and by when. An investee action always has a date.
  ADD CONSTRAINT "recommendations_investee_due_date" CHECK ("responsible_party" <> 'investee' OR "due_date" IS NOT NULL),
  ADD CONSTRAINT "recommendations_response_fields" CHECK (
    ("investee_response" IS NULL) = ("responded_at" IS NULL)
    AND ("responded_at" IS NULL) = ("responded_by_user_id" IS NULL)
    AND ("investee_response" IS NULL OR length(btrim("investee_response")) > 0)),
  ADD CONSTRAINT "recommendations_closed_fields" CHECK (
    ("status" <> 'open') = ("closed_at" IS NOT NULL)
    AND ("closed_at" IS NULL) = ("closed_by_user_id" IS NULL)
    AND ("closed_at" IS NULL) = ("closure_note" IS NULL)
    AND ("closure_note" IS NULL OR length(btrim("closure_note")) > 0));

-- ------------------------------------------------------------------------------------------
-- Guards (triggers, so they hold for every writer)
-- ------------------------------------------------------------------------------------------
CREATE FUNCTION prudent_guard_risk_alert() RETURNS trigger
  LANGUAGE plpgsql
  AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'open' THEN
      RAISE EXCEPTION 'a risk alert is raised open' USING ERRCODE = 'check_violation';
    END IF;
    PERFORM 1 FROM monitoring_reports
      WHERE id = NEW.raised_by_report_id AND tenant_id = NEW.tenant_id AND status = 'published';
    IF NOT FOUND THEN
      RAISE EXCEPTION 'a risk alert is raised only by a published report in this tenant'
        USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;

  IF (NEW.id, NEW.tenant_id, NEW.transaction_id, NEW.rule, NEW.raised_at, NEW.raised_by_report_id)
     IS DISTINCT FROM
     (OLD.id, OLD.tenant_id, OLD.transaction_id, OLD.rule, OLD.raised_at, OLD.raised_by_report_id) THEN
    RAISE EXCEPTION 'a risk alert''s identity and origin never change' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF OLD.status = 'resolved' THEN
    RAISE EXCEPTION 'a resolved risk alert never changes; a new breach raises a new alert'
      USING ERRCODE = 'check_violation';
  END IF;
  IF NOT ((OLD.status, NEW.status) IN (
      ('open', 'open'), ('open', 'acknowledged'), ('open', 'cleared'), ('open', 'resolved'),
      ('acknowledged', 'acknowledged'), ('acknowledged', 'cleared'), ('acknowledged', 'resolved'),
      ('cleared', 'open'), ('cleared', 'resolved'))) THEN
    RAISE EXCEPTION 'a risk alert cannot go from % to %', OLD.status, NEW.status
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.status = 'cleared' AND OLD.status <> 'cleared' THEN
    PERFORM 1 FROM monitoring_reports WHERE id = NEW.cleared_by_report_id AND status = 'published';
    IF NOT FOUND THEN
      RAISE EXCEPTION 'a risk alert is cleared only by a published report' USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER risk_alerts_guard
  BEFORE INSERT OR UPDATE ON "risk_alerts"
  FOR EACH ROW EXECUTE FUNCTION prudent_guard_risk_alert();
CREATE TRIGGER risk_alerts_no_delete
  BEFORE DELETE ON "risk_alerts"
  FOR EACH ROW EXECUTE FUNCTION prudent_refuse_ledger_mutation();
CREATE TRIGGER risk_alerts_no_truncate
  BEFORE TRUNCATE ON "risk_alerts"
  FOR EACH STATEMENT EXECUTE FUNCTION prudent_refuse_ledger_mutation();

-- An observation records a PUBLISHED report against an alert that is still being followed.
CREATE FUNCTION prudent_guard_alert_observation() RETURNS trigger
  LANGUAGE plpgsql
  AS $$
BEGIN
  PERFORM 1 FROM risk_alerts WHERE id = NEW.alert_id AND tenant_id = NEW.tenant_id AND status <> 'resolved'
    FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'an observation belongs to an unresolved alert in this tenant' USING ERRCODE = 'check_violation';
  END IF;
  PERFORM 1 FROM monitoring_reports WHERE id = NEW.report_id AND status = 'published';
  IF NOT FOUND THEN
    RAISE EXCEPTION 'an observation records a published report' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER risk_alert_observations_guard
  BEFORE INSERT ON "risk_alert_observations"
  FOR EACH ROW EXECUTE FUNCTION prudent_guard_alert_observation();
CREATE TRIGGER risk_alert_observations_append_only
  BEFORE UPDATE OR DELETE ON "risk_alert_observations"
  FOR EACH ROW EXECUTE FUNCTION prudent_refuse_ledger_mutation();
CREATE TRIGGER risk_alert_observations_no_truncate
  BEFORE TRUNCATE ON "risk_alert_observations"
  FOR EACH STATEMENT EXECUTE FUNCTION prudent_refuse_ledger_mutation();

-- Recommendations: Prudent writes and closes them; the investee may add its response, once,
-- while the recommendation is open, and change nothing else. Content never changes.
CREATE FUNCTION prudent_guard_recommendation() RETURNS trigger
  LANGUAGE plpgsql
  AS $$
DECLARE
  org_type text := prudent_current_org_type();
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF org_type IS DISTINCT FROM 'prudent' THEN
      RAISE EXCEPTION 'only Prudent records recommendations' USING ERRCODE = 'insufficient_privilege';
    END IF;
    IF NEW.status <> 'open' OR NEW.investee_response IS NOT NULL THEN
      RAISE EXCEPTION 'a recommendation starts open and unanswered' USING ERRCODE = 'check_violation';
    END IF;
    PERFORM 1 FROM transactions WHERE id = NEW.transaction_id AND tenant_id = NEW.tenant_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'recommendation refers to a transaction that is not in this tenant'
        USING ERRCODE = 'foreign_key_violation';
    END IF;
    RETURN NEW;
  END IF;

  IF (NEW.id, NEW.tenant_id, NEW.transaction_id, NEW.alert_id, NEW.title, NEW.action, NEW.priority,
      NEW.responsible_party, NEW.due_date, NEW.created_by_user_id, NEW.created_at)
     IS DISTINCT FROM
     (OLD.id, OLD.tenant_id, OLD.transaction_id, OLD.alert_id, OLD.title, OLD.action, OLD.priority,
      OLD.responsible_party, OLD.due_date, OLD.created_by_user_id, OLD.created_at) THEN
    RAISE EXCEPTION 'a recommendation''s content never changes; withdraw it and record a new one'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF OLD.status <> 'open' THEN
    RAISE EXCEPTION 'a % recommendation never changes', OLD.status USING ERRCODE = 'check_violation';
  END IF;
  IF (OLD.investee_response, OLD.responded_at, OLD.responded_by_user_id)
     IS DISTINCT FROM (NEW.investee_response, NEW.responded_at, NEW.responded_by_user_id) THEN
    IF OLD.investee_response IS NOT NULL THEN
      RAISE EXCEPTION 'the investee has already responded' USING ERRCODE = 'check_violation';
    END IF;
    IF org_type IS DISTINCT FROM 'investee' THEN
      RAISE EXCEPTION 'only the investee responds to a recommendation' USING ERRCODE = 'insufficient_privilege';
    END IF;
  END IF;
  IF (OLD.status, OLD.closed_at, OLD.closed_by_user_id, OLD.closure_note)
     IS DISTINCT FROM (NEW.status, NEW.closed_at, NEW.closed_by_user_id, NEW.closure_note)
     AND org_type IS DISTINCT FROM 'prudent' THEN
    RAISE EXCEPTION 'only Prudent closes a recommendation' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER recommendations_guard
  BEFORE INSERT OR UPDATE ON "recommendations"
  FOR EACH ROW EXECUTE FUNCTION prudent_guard_recommendation();
CREATE TRIGGER recommendations_no_delete
  BEFORE DELETE ON "recommendations"
  FOR EACH ROW EXECUTE FUNCTION prudent_refuse_ledger_mutation();
CREATE TRIGGER recommendations_no_truncate
  BEFORE TRUNCATE ON "recommendations"
  FOR EACH STATEMENT EXECUTE FUNCTION prudent_refuse_ledger_mutation();

-- ------------------------------------------------------------------------------------------
-- Access
-- ------------------------------------------------------------------------------------------
GRANT SELECT, INSERT, UPDATE ON "risk_alerts", "recommendations" TO prudent_app;
GRANT SELECT, INSERT ON "risk_alert_observations" TO prudent_app;

ALTER TABLE "risk_alerts" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "risk_alert_observations" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "recommendations" ENABLE ROW LEVEL SECURITY;

-- Alerts and recommendations are seen by Prudent and by both parties to the transaction (the
-- transactions policy decides who can see it): the investor is warned and the investee is told
-- (EBA GL/2020/06 para 273, ECB NPL guidance 3.6.3). Only Prudent raises and handles alerts.
CREATE POLICY record_access ON "risk_alerts" TO prudent_app
  USING ("tenant_id" = prudent_current_tenant() AND (
    prudent_current_org_type() = 'prudent'
    OR EXISTS (SELECT 1 FROM "transactions" t WHERE t."id" = "risk_alerts"."transaction_id")))
  WITH CHECK ("tenant_id" = prudent_current_tenant() AND prudent_current_org_type() = 'prudent');

CREATE POLICY record_access ON "risk_alert_observations" TO prudent_app
  USING ("tenant_id" = prudent_current_tenant() AND EXISTS (
    SELECT 1 FROM "risk_alerts" a WHERE a."id" = "risk_alert_observations"."alert_id"))
  WITH CHECK ("tenant_id" = prudent_current_tenant() AND prudent_current_org_type() = 'prudent');

-- The investee may update (its response only: the trigger enforces which columns) on its own
-- transactions; Prudent writes everything else.
CREATE POLICY record_access ON "recommendations" TO prudent_app
  USING ("tenant_id" = prudent_current_tenant() AND (
    prudent_current_org_type() = 'prudent'
    OR EXISTS (SELECT 1 FROM "transactions" t WHERE t."id" = "recommendations"."transaction_id")))
  WITH CHECK ("tenant_id" = prudent_current_tenant() AND (
    prudent_current_org_type() = 'prudent'
    OR (prudent_current_org_type() = 'investee' AND EXISTS (
      SELECT 1 FROM "transactions" t
       WHERE t."id" = "recommendations"."transaction_id" AND t."investee_org_id" = prudent_current_org()))));
