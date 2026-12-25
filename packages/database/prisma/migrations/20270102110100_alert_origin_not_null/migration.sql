-- ADR-032, follow-up to 20270102110000_alert_rules. A CHECK passes when it evaluates to NULL, and
-- length(btrim(NULL)) is NULL: as first written, a manual alert with no title or no detail passed
-- risk_alerts_origin. Every branch is now NULL-safe, and a scheduled alert must carry its title.
BEGIN;

ALTER TABLE risk_alerts DROP CONSTRAINT risk_alerts_origin;
ALTER TABLE risk_alerts ADD CONSTRAINT risk_alerts_origin CHECK (
  coalesce(CASE rule
    WHEN 'procurement_shortfall' THEN raised_by_report_id IS NOT NULL AND threshold_bps IS NOT NULL
      AND raised_by_user_id IS NULL AND milestone_id IS NULL AND title IS NULL AND detail IS NULL AND facts IS NULL
    WHEN 'adverse_price' THEN raised_by_report_id IS NULL AND threshold_bps IS NOT NULL
      AND raised_by_user_id IS NULL AND milestone_id IS NULL AND detail IS NULL AND facts IS NOT NULL
      AND coalesce(length(btrim(title)), 0) BETWEEN 1 AND 200
    WHEN 'milestone_overdue' THEN raised_by_report_id IS NULL AND threshold_bps IS NULL
      AND raised_by_user_id IS NULL AND milestone_id IS NOT NULL AND detail IS NULL AND facts IS NOT NULL
      AND coalesce(length(btrim(title)), 0) BETWEEN 1 AND 200
    WHEN 'manual' THEN raised_by_report_id IS NULL AND threshold_bps IS NULL AND raised_by_user_id IS NOT NULL
      AND milestone_id IS NULL AND facts IS NULL
      AND coalesce(length(btrim(title)), 0) BETWEEN 1 AND 200
      AND coalesce(length(btrim(detail)), 0) BETWEEN 1 AND 4000
  END, false)
);

COMMIT;
