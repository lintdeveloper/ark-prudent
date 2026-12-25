-- Correct `prudent_refuse_under_closed_transaction` (ADR-033). PL/pgSQL resolves NEW.status while
-- evaluating the alert exception even when the table is not risk_alerts, so a write under a closed
-- transaction into a table without a status column (repayments, amendments, evidence, returns,
-- observations) failed with "record new has no field status" instead of the intended refusal. The
-- write was still refused; the error was wrong. The alert exception is now its own nested branch.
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
    -- Staff may still acknowledge or resolve an alert left on a closed transaction; nothing else.
    IF TG_TABLE_NAME = 'risk_alerts' AND TG_OP = 'UPDATE' THEN
      IF NEW.status IN ('acknowledged', 'resolved') AND NEW.status IS DISTINCT FROM OLD.status THEN
        RETURN NEW;
      END IF;
    END IF;
    RAISE EXCEPTION '% of % refused: the transaction is closed, and its records are final', TG_OP, TG_TABLE_NAME
      USING ERRCODE = 'check_violation', CONSTRAINT = 'transaction_closed';
  END IF;
  RETURN NEW;
END
$$;
