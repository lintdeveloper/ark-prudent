-- ADR-032: a transaction's activity history, read from the audit trail. Until now the trail was
-- isolated per tenant only, so an investor or investee session could read every party's entries,
-- and only the API stood in the way. Reading is now narrowed in the database: Prudent (and
-- tenant-only system paths) read the whole trail; a party reads only the entries that make up the
-- history of a transaction it can see, of the kinds a party is shown. Drafts, review returns and
-- evidence handling stay Prudent's.
BEGIN;

DROP POLICY "tenant_isolation" ON audit_events;

CREATE POLICY "audit_append" ON audit_events FOR INSERT TO prudent_app
  WITH CHECK (tenant_id = prudent_current_tenant());

CREATE POLICY "audit_read" ON audit_events FOR SELECT TO prudent_app
  USING (
    tenant_id = prudent_current_tenant()
    AND (
      prudent_current_org() IS NULL
      OR prudent_current_org_type() = 'prudent'
      OR (
        event_type IN (
          'transaction.created', 'transaction.amended', 'repayment.recorded',
          'milestone.set', 'milestone.revised', 'milestone.achieved', 'milestone.cancelled',
          'monitoring_report.published', 'monitoring_report.superseded',
          'alert.raised', 'alert.observed', 'alert.acknowledged', 'alert.cleared', 'alert.reopened', 'alert.resolved',
          'recommendation.recorded', 'recommendation.answered', 'recommendation.closed'
        )
        -- The transactions policy decides which transactions the party can see.
        AND EXISTS (SELECT 1 FROM transactions t WHERE t.id::text = audit_events.payload ->> 'transactionId')
      )
    )
  );

-- One transaction's history without scanning the tenant's whole trail.
CREATE INDEX audit_events_transaction ON audit_events (tenant_id, (payload ->> 'transactionId'), seq)
  WHERE payload ? 'transactionId';

COMMIT;
