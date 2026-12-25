-- Session 19 (ADR-035): every reference stays inside its row's tenant, for every writer.
--
-- A foreign key is checked WITHOUT row-level security, so `transaction_id -> transactions(id)` is
-- satisfied by ANOTHER tenant's transaction. 20 of the schema's 73 foreign keys carry tenant_id and
-- cannot cross; 50 do not. Some tables' guard triggers already refused a cross-tenant transaction,
-- but a probe as the runtime role found the rest open: a manual alert filed against another
-- tenant's transaction, a transaction whose investor is another tenant's organization, and every
-- "who did this" column (created_by, recorded_by, raised_by, …) accepting another tenant's user.
-- Row-level security still hid such rows from the other tenant, so nothing leaked; the records were
-- simply wrong, and only a direct database write could make them.
--
-- The fix is one generic trigger per table, given its (column, parent table) pairs. It looks the
-- parent up as the function owner (SECURITY DEFINER: row-level security would hide the very row it
-- must compare) and refuses unless the parent's tenant_id equals the row's. An UPDATE is checked
-- only when the reference or the tenant changes. A composite key that pins a row to the same
-- transaction (an observation's report, a reversal's repayment, …) is covered through that
-- transaction's own check, so it is not listed again.
--
-- Pre-flight: an existing cross-tenant reference stops the deploy with its name, rather than being
-- grandfathered in silently.

DO $$
DECLARE
  bad text;
BEGIN
  SELECT string_agg(ref || ' (' || n || ')', ', ') INTO bad FROM (
    SELECT 'invitations.revoked_by_user_id' AS ref, count(*) AS n FROM invitations c JOIN users p ON p.id = c.revoked_by_user_id
     WHERE p.tenant_id <> c.tenant_id
    UNION ALL
    SELECT 'invitations.organization_id' AS ref, count(*) AS n FROM invitations c JOIN organizations p ON p.id = c.organization_id
     WHERE p.tenant_id <> c.tenant_id
    UNION ALL
    SELECT 'invitations.invited_by_user_id' AS ref, count(*) AS n FROM invitations c JOIN users p ON p.id = c.invited_by_user_id
     WHERE p.tenant_id <> c.tenant_id
    UNION ALL
    SELECT 'invitations.accepted_user_id' AS ref, count(*) AS n FROM invitations c JOIN users p ON p.id = c.accepted_user_id
     WHERE p.tenant_id <> c.tenant_id
    UNION ALL
    SELECT 'milestones.transaction_id' AS ref, count(*) AS n FROM milestones c JOIN transactions p ON p.id = c.transaction_id
     WHERE p.tenant_id <> c.tenant_id
    UNION ALL
    SELECT 'milestones.achieved_by_user_id' AS ref, count(*) AS n FROM milestones c JOIN users p ON p.id = c.achieved_by_user_id
     WHERE p.tenant_id <> c.tenant_id
    UNION ALL
    SELECT 'milestones.created_by_user_id' AS ref, count(*) AS n FROM milestones c JOIN users p ON p.id = c.created_by_user_id
     WHERE p.tenant_id <> c.tenant_id
    UNION ALL
    SELECT 'milestones.cancelled_by_user_id' AS ref, count(*) AS n FROM milestones c JOIN users p ON p.id = c.cancelled_by_user_id
     WHERE p.tenant_id <> c.tenant_id
    UNION ALL
    SELECT 'monitoring_evidence.report_id' AS ref, count(*) AS n FROM monitoring_evidence c JOIN monitoring_reports p ON p.id = c.report_id
     WHERE p.tenant_id <> c.tenant_id
    UNION ALL
    SELECT 'monitoring_evidence.uploaded_by_user_id' AS ref, count(*) AS n FROM monitoring_evidence c JOIN users p ON p.id = c.uploaded_by_user_id
     WHERE p.tenant_id <> c.tenant_id
    UNION ALL
    SELECT 'monitoring_report_returns.report_id' AS ref, count(*) AS n FROM monitoring_report_returns c JOIN monitoring_reports p ON p.id = c.report_id
     WHERE p.tenant_id <> c.tenant_id
    UNION ALL
    SELECT 'monitoring_report_returns.returned_by_user_id' AS ref, count(*) AS n FROM monitoring_report_returns c JOIN users p ON p.id = c.returned_by_user_id
     WHERE p.tenant_id <> c.tenant_id
    UNION ALL
    SELECT 'monitoring_reports.created_by_user_id' AS ref, count(*) AS n FROM monitoring_reports c JOIN users p ON p.id = c.created_by_user_id
     WHERE p.tenant_id <> c.tenant_id
    UNION ALL
    SELECT 'monitoring_reports.published_by_user_id' AS ref, count(*) AS n FROM monitoring_reports c JOIN users p ON p.id = c.published_by_user_id
     WHERE p.tenant_id <> c.tenant_id
    UNION ALL
    SELECT 'monitoring_reports.transaction_id' AS ref, count(*) AS n FROM monitoring_reports c JOIN transactions p ON p.id = c.transaction_id
     WHERE p.tenant_id <> c.tenant_id
    UNION ALL
    SELECT 'monitoring_reports.submitted_by_user_id' AS ref, count(*) AS n FROM monitoring_reports c JOIN users p ON p.id = c.submitted_by_user_id
     WHERE p.tenant_id <> c.tenant_id
    UNION ALL
    SELECT 'organization_memberships.user_id' AS ref, count(*) AS n FROM organization_memberships c JOIN users p ON p.id = c.user_id
     WHERE p.tenant_id <> c.tenant_id
    UNION ALL
    SELECT 'organization_memberships.status_changed_by_user_id' AS ref, count(*) AS n FROM organization_memberships c JOIN users p ON p.id = c.status_changed_by_user_id
     WHERE p.tenant_id <> c.tenant_id
    UNION ALL
    SELECT 'organization_memberships.organization_id' AS ref, count(*) AS n FROM organization_memberships c JOIN organizations p ON p.id = c.organization_id
     WHERE p.tenant_id <> c.tenant_id
    UNION ALL
    SELECT 'organizations.created_by_user_id' AS ref, count(*) AS n FROM organizations c JOIN users p ON p.id = c.created_by_user_id
     WHERE p.tenant_id <> c.tenant_id
    UNION ALL
    SELECT 'organizations.verified_by_user_id' AS ref, count(*) AS n FROM organizations c JOIN users p ON p.id = c.verified_by_user_id
     WHERE p.tenant_id <> c.tenant_id
    UNION ALL
    SELECT 'principal_repayments.transaction_id' AS ref, count(*) AS n FROM principal_repayments c JOIN transactions p ON p.id = c.transaction_id
     WHERE p.tenant_id <> c.tenant_id
    UNION ALL
    SELECT 'principal_repayments.recorded_by_user_id' AS ref, count(*) AS n FROM principal_repayments c JOIN users p ON p.id = c.recorded_by_user_id
     WHERE p.tenant_id <> c.tenant_id
    UNION ALL
    SELECT 'recommendations.responded_by_user_id' AS ref, count(*) AS n FROM recommendations c JOIN users p ON p.id = c.responded_by_user_id
     WHERE p.tenant_id <> c.tenant_id
    UNION ALL
    SELECT 'recommendations.created_by_user_id' AS ref, count(*) AS n FROM recommendations c JOIN users p ON p.id = c.created_by_user_id
     WHERE p.tenant_id <> c.tenant_id
    UNION ALL
    SELECT 'recommendations.transaction_id' AS ref, count(*) AS n FROM recommendations c JOIN transactions p ON p.id = c.transaction_id
     WHERE p.tenant_id <> c.tenant_id
    UNION ALL
    SELECT 'recommendations.closed_by_user_id' AS ref, count(*) AS n FROM recommendations c JOIN users p ON p.id = c.closed_by_user_id
     WHERE p.tenant_id <> c.tenant_id
    UNION ALL
    SELECT 'risk_alert_observations.transaction_id' AS ref, count(*) AS n FROM risk_alert_observations c JOIN transactions p ON p.id = c.transaction_id
     WHERE p.tenant_id <> c.tenant_id
    UNION ALL
    SELECT 'risk_alerts.acknowledged_by_user_id' AS ref, count(*) AS n FROM risk_alerts c JOIN users p ON p.id = c.acknowledged_by_user_id
     WHERE p.tenant_id <> c.tenant_id
    UNION ALL
    SELECT 'risk_alerts.resolved_by_user_id' AS ref, count(*) AS n FROM risk_alerts c JOIN users p ON p.id = c.resolved_by_user_id
     WHERE p.tenant_id <> c.tenant_id
    UNION ALL
    SELECT 'risk_alerts.milestone_id' AS ref, count(*) AS n FROM risk_alerts c JOIN milestones p ON p.id = c.milestone_id
     WHERE p.tenant_id <> c.tenant_id
    UNION ALL
    SELECT 'risk_alerts.raised_by_user_id' AS ref, count(*) AS n FROM risk_alerts c JOIN users p ON p.id = c.raised_by_user_id
     WHERE p.tenant_id <> c.tenant_id
    UNION ALL
    SELECT 'risk_alerts.transaction_id' AS ref, count(*) AS n FROM risk_alerts c JOIN transactions p ON p.id = c.transaction_id
     WHERE p.tenant_id <> c.tenant_id
    UNION ALL
    SELECT 'transaction_access_grants.ended_by_user_id' AS ref, count(*) AS n FROM transaction_access_grants c JOIN users p ON p.id = c.ended_by_user_id
     WHERE p.tenant_id <> c.tenant_id
    UNION ALL
    SELECT 'transaction_access_grants.transaction_id' AS ref, count(*) AS n FROM transaction_access_grants c JOIN transactions p ON p.id = c.transaction_id
     WHERE p.tenant_id <> c.tenant_id
    UNION ALL
    SELECT 'transaction_access_grants.created_by_user_id' AS ref, count(*) AS n FROM transaction_access_grants c JOIN users p ON p.id = c.created_by_user_id
     WHERE p.tenant_id <> c.tenant_id
    UNION ALL
    SELECT 'transaction_amendments.made_by_user_id' AS ref, count(*) AS n FROM transaction_amendments c JOIN users p ON p.id = c.made_by_user_id
     WHERE p.tenant_id <> c.tenant_id
    UNION ALL
    SELECT 'transaction_amendments.transaction_id' AS ref, count(*) AS n FROM transaction_amendments c JOIN transactions p ON p.id = c.transaction_id
     WHERE p.tenant_id <> c.tenant_id
    UNION ALL
    SELECT 'transactions.investor_org_id' AS ref, count(*) AS n FROM transactions c JOIN organizations p ON p.id = c.investor_org_id
     WHERE p.tenant_id <> c.tenant_id
    UNION ALL
    SELECT 'transactions.investee_org_id' AS ref, count(*) AS n FROM transactions c JOIN organizations p ON p.id = c.investee_org_id
     WHERE p.tenant_id <> c.tenant_id
    UNION ALL
    SELECT 'transactions.created_by_user_id' AS ref, count(*) AS n FROM transactions c JOIN users p ON p.id = c.created_by_user_id
     WHERE p.tenant_id <> c.tenant_id
    UNION ALL
    SELECT 'transactions.closed_by_user_id' AS ref, count(*) AS n FROM transactions c JOIN users p ON p.id = c.closed_by_user_id
     WHERE p.tenant_id <> c.tenant_id
  ) v WHERE n > 0;
  IF bad IS NOT NULL THEN
    RAISE EXCEPTION 'cross-tenant references exist and must be corrected before this migration: %', bad;
  END IF;
END $$;

CREATE FUNCTION prudent_guard_same_tenant() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
  AS $$
DECLARE
  new_row jsonb := to_jsonb(NEW);
  old_row jsonb;
  i int := 0;
  col text;
  parent text;
  ref uuid;
  parent_tenant uuid;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    old_row := to_jsonb(OLD);
  END IF;
  WHILE i < TG_NARGS LOOP
    col := TG_ARGV[i];
    parent := TG_ARGV[i + 1];
    i := i + 2;
    ref := (new_row ->> col)::uuid;
    CONTINUE WHEN ref IS NULL;
    CONTINUE WHEN TG_OP = 'UPDATE'
      AND (old_row ->> col) IS NOT DISTINCT FROM (new_row ->> col)
      AND (old_row ->> 'tenant_id') IS NOT DISTINCT FROM (new_row ->> 'tenant_id');
    parent_tenant := NULL;
    EXECUTE format('SELECT tenant_id FROM %I WHERE id = $1', parent) INTO parent_tenant USING ref;
    IF parent_tenant IS DISTINCT FROM (new_row ->> 'tenant_id')::uuid THEN
      RAISE EXCEPTION '%.% refers to a % row outside this tenant', TG_TABLE_NAME, col, parent
        USING ERRCODE = 'foreign_key_violation', CONSTRAINT = TG_TABLE_NAME || '_same_tenant';
    END IF;
  END LOOP;
  RETURN NEW;
END
$$;

CREATE TRIGGER invitations_same_tenant BEFORE INSERT OR UPDATE ON invitations
  FOR EACH ROW EXECUTE FUNCTION prudent_guard_same_tenant('revoked_by_user_id', 'users', 'organization_id', 'organizations', 'invited_by_user_id', 'users', 'accepted_user_id', 'users');

CREATE TRIGGER milestones_same_tenant BEFORE INSERT OR UPDATE ON milestones
  FOR EACH ROW EXECUTE FUNCTION prudent_guard_same_tenant('transaction_id', 'transactions', 'achieved_by_user_id', 'users', 'created_by_user_id', 'users', 'cancelled_by_user_id', 'users');

CREATE TRIGGER monitoring_evidence_same_tenant BEFORE INSERT OR UPDATE ON monitoring_evidence
  FOR EACH ROW EXECUTE FUNCTION prudent_guard_same_tenant('report_id', 'monitoring_reports', 'uploaded_by_user_id', 'users');

CREATE TRIGGER monitoring_report_returns_same_tenant BEFORE INSERT OR UPDATE ON monitoring_report_returns
  FOR EACH ROW EXECUTE FUNCTION prudent_guard_same_tenant('report_id', 'monitoring_reports', 'returned_by_user_id', 'users');

CREATE TRIGGER monitoring_reports_same_tenant BEFORE INSERT OR UPDATE ON monitoring_reports
  FOR EACH ROW EXECUTE FUNCTION prudent_guard_same_tenant('created_by_user_id', 'users', 'published_by_user_id', 'users', 'transaction_id', 'transactions', 'submitted_by_user_id', 'users');

CREATE TRIGGER organization_memberships_same_tenant BEFORE INSERT OR UPDATE ON organization_memberships
  FOR EACH ROW EXECUTE FUNCTION prudent_guard_same_tenant('user_id', 'users', 'status_changed_by_user_id', 'users', 'organization_id', 'organizations');

CREATE TRIGGER organizations_same_tenant BEFORE INSERT OR UPDATE ON organizations
  FOR EACH ROW EXECUTE FUNCTION prudent_guard_same_tenant('created_by_user_id', 'users', 'verified_by_user_id', 'users');

CREATE TRIGGER principal_repayments_same_tenant BEFORE INSERT OR UPDATE ON principal_repayments
  FOR EACH ROW EXECUTE FUNCTION prudent_guard_same_tenant('transaction_id', 'transactions', 'recorded_by_user_id', 'users');

CREATE TRIGGER recommendations_same_tenant BEFORE INSERT OR UPDATE ON recommendations
  FOR EACH ROW EXECUTE FUNCTION prudent_guard_same_tenant('responded_by_user_id', 'users', 'created_by_user_id', 'users', 'transaction_id', 'transactions', 'closed_by_user_id', 'users');

CREATE TRIGGER risk_alert_observations_same_tenant BEFORE INSERT OR UPDATE ON risk_alert_observations
  FOR EACH ROW EXECUTE FUNCTION prudent_guard_same_tenant('transaction_id', 'transactions');

CREATE TRIGGER risk_alerts_same_tenant BEFORE INSERT OR UPDATE ON risk_alerts
  FOR EACH ROW EXECUTE FUNCTION prudent_guard_same_tenant('acknowledged_by_user_id', 'users', 'resolved_by_user_id', 'users', 'milestone_id', 'milestones', 'raised_by_user_id', 'users', 'transaction_id', 'transactions');

CREATE TRIGGER transaction_access_grants_same_tenant BEFORE INSERT OR UPDATE ON transaction_access_grants
  FOR EACH ROW EXECUTE FUNCTION prudent_guard_same_tenant('ended_by_user_id', 'users', 'transaction_id', 'transactions', 'created_by_user_id', 'users');

CREATE TRIGGER transaction_amendments_same_tenant BEFORE INSERT OR UPDATE ON transaction_amendments
  FOR EACH ROW EXECUTE FUNCTION prudent_guard_same_tenant('made_by_user_id', 'users', 'transaction_id', 'transactions');

CREATE TRIGGER transactions_same_tenant BEFORE INSERT OR UPDATE ON transactions
  FOR EACH ROW EXECUTE FUNCTION prudent_guard_same_tenant('investor_org_id', 'organizations', 'investee_org_id', 'organizations', 'created_by_user_id', 'users', 'closed_by_user_id', 'users');

