-- Session 17.1 (ADR-033). The closed-transaction guard let any UPDATE of an alert on a closed
-- transaction through if its status moved to acknowledged or resolved, whatever ELSE the statement
-- changed. The general alert guard protects identity, origin and threshold, but not severity, the
-- scheduled reading (facts), the cleared fields or the acknowledgement fields, so a writer could
-- re-grade an alert, rewrite its reading or forge an acknowledgement in the same statement as a
-- resolution. Reproduced as the schema owner and as prudent_app before this migration.
--
-- The exception is now an allowlist taken from the application's own writes
-- (RiskAlert.acknowledge / RiskAlert.resolve, PrismaRiskAlertRepository.saveInTransaction):
--   acknowledge: open -> acknowledged; only acknowledged_by_user_id, acknowledged_at,
--                acknowledged_note and updated_at change.
--   resolve:     open | acknowledged | cleared -> resolved; only resolved_by_user_id, resolved_at,
--                resolution_reason, updated_at, and cleared_at / cleared_by_report_id (set to NULL),
--                change. An earlier acknowledgement is kept as it was.
-- The application writes back every column it loaded, so an unchanged timestamp must compare equal
-- after a round trip through a JavaScript Date (millisecond precision): acknowledged_at is compared
-- at millisecond precision on both sides. Every other column must be exactly unchanged.
-- The general guard and the CHECK constraints still run: this only narrows what a closed
-- transaction allows.
CREATE OR REPLACE FUNCTION prudent_refuse_under_closed_transaction() RETURNS trigger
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
    IF TG_TABLE_NAME = 'risk_alerts' AND TG_OP = 'UPDATE' THEN
      -- The columns neither operation may touch.
      IF ROW(NEW.id, NEW.tenant_id, NEW.transaction_id, NEW.rule, NEW.severity, NEW.threshold_bps,
             NEW.raised_at, NEW.raised_by_report_id, NEW.raised_by_user_id, NEW.milestone_id, NEW.title,
             NEW.detail, NEW.facts)
         IS NOT DISTINCT FROM
         ROW(OLD.id, OLD.tenant_id, OLD.transaction_id, OLD.rule, OLD.severity, OLD.threshold_bps,
             OLD.raised_at, OLD.raised_by_report_id, OLD.raised_by_user_id, OLD.milestone_id, OLD.title,
             OLD.detail, OLD.facts) THEN
        -- Acknowledge: nothing but the acknowledgement.
        IF OLD.status = 'open' AND NEW.status = 'acknowledged'
           AND ROW(NEW.cleared_at, NEW.cleared_by_report_id, NEW.resolved_by_user_id, NEW.resolved_at,
                   NEW.resolution_reason)
               IS NOT DISTINCT FROM
               ROW(OLD.cleared_at, OLD.cleared_by_report_id, OLD.resolved_by_user_id, OLD.resolved_at,
                   OLD.resolution_reason) THEN
          RETURN NEW;
        END IF;
        -- Resolve: the resolution, the cleared pair emptied, any acknowledgement kept.
        IF OLD.status IN ('open', 'acknowledged', 'cleared') AND NEW.status = 'resolved'
           AND NEW.cleared_at IS NULL AND NEW.cleared_by_report_id IS NULL
           AND ROW(NEW.acknowledged_by_user_id, date_trunc('milliseconds', NEW.acknowledged_at),
                   NEW.acknowledged_note)
               IS NOT DISTINCT FROM
               ROW(OLD.acknowledged_by_user_id, date_trunc('milliseconds', OLD.acknowledged_at),
                   OLD.acknowledged_note) THEN
          RETURN NEW;
        END IF;
      END IF;
    END IF;
    RAISE EXCEPTION '% of % refused: the transaction is closed, and its records are final', TG_OP, TG_TABLE_NAME
      USING ERRCODE = 'check_violation', CONSTRAINT = 'transaction_closed';
  END IF;
  RETURN NEW;
END
$$;
