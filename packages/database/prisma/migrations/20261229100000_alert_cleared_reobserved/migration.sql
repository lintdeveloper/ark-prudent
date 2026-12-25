-- S1/session-11 review fix (ADR-027): a cleared alert is observed again by the next published
-- report, and when that report is also within the threshold the alert stays cleared. The guard
-- refused cleared -> cleared, which rolled back the PUBLICATION of every compliant report after a
-- clearing. Only the transition list changes.

CREATE OR REPLACE FUNCTION prudent_guard_risk_alert() RETURNS trigger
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
      ('cleared', 'open'), ('cleared', 'cleared'), ('cleared', 'resolved'))) THEN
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
