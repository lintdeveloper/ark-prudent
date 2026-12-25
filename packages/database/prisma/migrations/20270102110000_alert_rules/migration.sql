-- ADR-032: risk alerts from more than a published report. Prudent raises one by hand from what it
-- saw; a milestone past its due date unmet raises one; a market price that has fallen below the
-- projected sale price by more than the transaction's threshold raises one. The shortfall rule
-- (ADR-027) is unchanged.
BEGIN;

ALTER TABLE risk_alerts
  ALTER COLUMN raised_by_report_id DROP NOT NULL,
  ALTER COLUMN threshold_bps DROP NOT NULL,
  ADD COLUMN title VARCHAR(200),
  ADD COLUMN detail TEXT,
  ADD COLUMN raised_by_user_id UUID REFERENCES users(id) ON UPDATE CASCADE ON DELETE RESTRICT,
  ADD COLUMN milestone_id UUID REFERENCES milestones(id) ON UPDATE RESTRICT ON DELETE RESTRICT,
  -- The latest reading behind a scheduled rule (price, or the milestone as it stood); each reading
  -- is also kept in the audit trail.
  ADD COLUMN facts JSONB;

ALTER TABLE risk_alerts DROP CONSTRAINT risk_alerts_rule;
ALTER TABLE risk_alerts ADD CONSTRAINT risk_alerts_rule
  CHECK (rule IN ('procurement_shortfall', 'adverse_price', 'milestone_overdue', 'manual'));

-- Each rule has exactly one kind of origin.
ALTER TABLE risk_alerts ADD CONSTRAINT risk_alerts_origin CHECK (
  CASE rule
    WHEN 'procurement_shortfall' THEN raised_by_report_id IS NOT NULL AND threshold_bps IS NOT NULL
      AND raised_by_user_id IS NULL AND milestone_id IS NULL AND title IS NULL AND detail IS NULL AND facts IS NULL
    WHEN 'adverse_price' THEN raised_by_report_id IS NULL AND threshold_bps IS NOT NULL
      AND raised_by_user_id IS NULL AND milestone_id IS NULL AND detail IS NULL AND facts IS NOT NULL
    WHEN 'milestone_overdue' THEN raised_by_report_id IS NULL AND threshold_bps IS NULL
      AND raised_by_user_id IS NULL AND milestone_id IS NOT NULL AND detail IS NULL AND facts IS NOT NULL
    WHEN 'manual' THEN raised_by_report_id IS NULL AND threshold_bps IS NULL AND raised_by_user_id IS NOT NULL
      AND milestone_id IS NULL AND facts IS NULL
      AND length(btrim(title)) BETWEEN 1 AND 200 AND length(btrim(detail)) BETWEEN 1 AND 4000
  END
);

-- A shortfall is cleared only by a published report; a scheduled rule clears itself when its
-- condition ends; a manual alert is never cleared, only resolved by a person.
ALTER TABLE risk_alerts DROP CONSTRAINT risk_alerts_cleared_fields;
ALTER TABLE risk_alerts ADD CONSTRAINT risk_alerts_cleared_fields CHECK (
  (status = 'cleared') = (cleared_at IS NOT NULL)
  AND (rule <> 'procurement_shortfall' OR (cleared_at IS NULL) = (cleared_by_report_id IS NULL))
  AND (rule = 'procurement_shortfall' OR cleared_by_report_id IS NULL)
  AND (rule <> 'manual' OR cleared_at IS NULL)
);

-- One unresolved alert per transaction and rule, and per milestone for the milestone rule. Manual
-- alerts are each their own.
DROP INDEX risk_alerts_one_unresolved;
CREATE UNIQUE INDEX risk_alerts_one_unresolved ON risk_alerts
  (transaction_id, rule, coalesce(milestone_id, '00000000-0000-0000-0000-000000000000'::uuid))
  WHERE status <> 'resolved' AND rule <> 'manual';

CREATE OR REPLACE FUNCTION prudent_guard_risk_alert() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'open' THEN
      RAISE EXCEPTION 'a risk alert is raised open' USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.rule = 'procurement_shortfall' THEN
      PERFORM 1 FROM monitoring_reports
        WHERE id = NEW.raised_by_report_id AND tenant_id = NEW.tenant_id AND status = 'published';
      IF NOT FOUND THEN
        RAISE EXCEPTION 'a risk alert is raised only by a published report in this tenant'
          USING ERRCODE = 'check_violation';
      END IF;
    ELSIF NEW.rule = 'milestone_overdue' THEN
      PERFORM 1 FROM milestones
        WHERE id = NEW.milestone_id AND transaction_id = NEW.transaction_id AND tenant_id = NEW.tenant_id;
      IF NOT FOUND THEN
        RAISE EXCEPTION 'a milestone alert names a milestone of its own transaction' USING ERRCODE = 'check_violation';
      END IF;
    END IF;
    RETURN NEW;
  END IF;

  IF (NEW.id, NEW.tenant_id, NEW.transaction_id, NEW.rule, NEW.raised_at, NEW.raised_by_report_id,
      NEW.raised_by_user_id, NEW.milestone_id, NEW.title, NEW.detail, NEW.threshold_bps)
     IS DISTINCT FROM
     (OLD.id, OLD.tenant_id, OLD.transaction_id, OLD.rule, OLD.raised_at, OLD.raised_by_report_id,
      OLD.raised_by_user_id, OLD.milestone_id, OLD.title, OLD.detail, OLD.threshold_bps) THEN
    RAISE EXCEPTION 'a risk alert''s identity and origin never change' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF OLD.status = 'resolved' THEN
    RAISE EXCEPTION 'a resolved risk alert never changes; a new breach raises a new alert'
      USING ERRCODE = 'check_violation';
  END IF;
  IF NOT ((OLD.status, NEW.status) IN (
      ('open', 'open'), ('open', 'acknowledged'), ('open', 'cleared'), ('open', 'resolved'),
      ('acknowledged', 'acknowledged'), ('acknowledged', 'cleared'), ('acknowledged', 'resolved'),
      ('cleared', 'open'), ('cleared', 'cleared'), ('cleared', 'resolved'))) THEN
    RAISE EXCEPTION 'a risk alert cannot go from % to %', OLD.status, NEW.status
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.status = 'cleared' AND OLD.status <> 'cleared' AND NEW.rule = 'procurement_shortfall' THEN
    PERFORM 1 FROM monitoring_reports WHERE id = NEW.cleared_by_report_id AND status = 'published';
    IF NOT FOUND THEN
      RAISE EXCEPTION 'a risk alert is cleared only by a published report' USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF NEW.facts IS DISTINCT FROM OLD.facts AND NEW.rule NOT IN ('adverse_price', 'milestone_overdue') THEN
    RAISE EXCEPTION 'only a scheduled rule''s reading changes' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;

-- The scheduled rules run for every tenant, from a process that has no tenant until it picks one.
-- This lists the tenants and nothing else.
CREATE FUNCTION prudent_tenant_ids() RETURNS SETOF uuid LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = public AS $$ SELECT id FROM tenants ORDER BY id $$;
REVOKE ALL ON FUNCTION prudent_tenant_ids() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION prudent_tenant_ids() TO prudent_app;

COMMIT;
