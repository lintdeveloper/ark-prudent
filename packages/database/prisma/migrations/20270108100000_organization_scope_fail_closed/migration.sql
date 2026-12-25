-- Session 21, Workstream B: no policy may treat a MISSING organization scope as permission.
--
-- 20270101110000 (organizations.record_read) and 20270103090000 / 20270105090000
-- (audit_events.audit_read) each began with `prudent_current_org() IS NULL OR ...`: a transaction
-- scoped to the tenant but to no organization saw EVERY organization and the WHOLE audit trail. It
-- was added for the system's own flows that run before a membership is resolved. Those flows now
-- carry an organization scope or need none:
--   - the membership lookup reads the person and membership (tenant_read policies), narrows the
--     transaction to that membership's organization, and only then reads the organization row,
--     which `id = prudent_current_org()` admits (MembershipService.lookup);
--   - password-reset mail does the same (PasswordResetMailer);
--   - accepting an invitation reads organizations only inside prudent_accept_invitation(), a
--     SECURITY DEFINER function, and writes audit_events without reading them back;
--   - audit verification runs as the Prudent administrator's organization (asMember).
-- So a forgotten organization scope now shows nothing, the same rule the transaction-level
-- policies already followed. The other clauses are unchanged; the event list is copied verbatim
-- from 20270105090000.

BEGIN;

ALTER POLICY record_read ON "organizations"
  USING ("tenant_id" = prudent_current_tenant() AND (
    prudent_current_org_type() = 'prudent'
    OR "type" = 'prudent'
    OR "id" = prudent_current_org()
    OR EXISTS (SELECT 1 FROM "transactions" t
                WHERE t."investee_org_id" = "organizations"."id" OR t."investor_org_id" = "organizations"."id")));

ALTER POLICY "audit_read" ON audit_events
  USING (
    tenant_id = prudent_current_tenant()
    AND (
      prudent_current_org_type() = 'prudent'
      OR (
        event_type IN (
          'transaction.created', 'transaction.amended', 'transaction.closed', 'access_grant.ended',
          'repayment.recorded', 'repayment.reversed',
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

COMMIT;
