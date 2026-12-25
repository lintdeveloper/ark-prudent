-- Repayment reversal (ADR-034). The ledger stays append-only: a repayment recorded in error is
-- undone by a COMPENSATING entry in the same ledger, with a negative amount equal to the
-- original's, its own reference, a reason, and a link to the entry it reverses. Every figure that
-- sums the ledger (outstanding principal, the over-repayment, closure, grant-ending and archive
-- guards, exposure) therefore nets the pair to zero with no change of its own.
--
-- Rules, enforced here for every writer, the schema owner included:
--   * an entry is either a repayment (amount > 0, no link, no reason) or a reversal (amount < 0,
--     a link, a reason of 1..500 characters): `principal_repayments_entry_kind`;
--   * a reversal names an entry of the SAME transaction: composite foreign key;
--   * a repayment is reversed at most once: unique index `principal_repayments_reversed_once`;
--   * a reversal reverses a repayment, never another reversal, for exactly its amount, dated no
--     earlier than it, and is recorded by an active Prudent administrator of the tenant;
--   * nothing is recorded under a closed transaction (`principal_repayments_not_closed`, ADR-033):
--     a reversal never reopens one.
-- No existing row changes: every row today is a repayment with a positive amount, which the new
-- CHECK accepts as it stands.

ALTER TABLE principal_repayments
  ADD COLUMN reverses_repayment_id UUID,
  ADD COLUMN reversal_reason VARCHAR(500);

CREATE UNIQUE INDEX principal_repayments_id_transaction_id_key ON principal_repayments (id, transaction_id);

ALTER TABLE principal_repayments
  ADD CONSTRAINT principal_repayments_reverses_fkey
    FOREIGN KEY (reverses_repayment_id, transaction_id)
    REFERENCES principal_repayments (id, transaction_id) ON UPDATE RESTRICT ON DELETE RESTRICT;

CREATE UNIQUE INDEX principal_repayments_reversed_once
  ON principal_repayments (reverses_repayment_id) WHERE reverses_repayment_id IS NOT NULL;

ALTER TABLE principal_repayments DROP CONSTRAINT principal_repayments_amount_positive;
ALTER TABLE principal_repayments ADD CONSTRAINT principal_repayments_entry_kind CHECK (
  CASE WHEN reverses_repayment_id IS NULL
    THEN amount_kobo > 0 AND reversal_reason IS NULL
    ELSE amount_kobo < 0 AND coalesce(length(btrim(reversal_reason)), 0) BETWEEN 1 AND 500
  END
);

CREATE OR REPLACE FUNCTION prudent_guard_principal_repayment() RETURNS trigger
  LANGUAGE plpgsql
  AS $$
DECLARE
  capital bigint;
  repaid bigint;
  target record;
BEGIN
  SELECT capital_deployed_kobo INTO capital
    FROM transactions WHERE id = NEW.transaction_id AND tenant_id = NEW.tenant_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'repayment refers to a transaction that is not visible in this tenant'
      USING ERRCODE = 'foreign_key_violation';
  END IF;

  IF NEW.reverses_repayment_id IS NOT NULL THEN
    SELECT amount_kobo, received_on, reverses_repayment_id INTO target
      FROM principal_repayments
     WHERE id = NEW.reverses_repayment_id AND transaction_id = NEW.transaction_id AND tenant_id = NEW.tenant_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'a reversal names a repayment of its own transaction'
        USING ERRCODE = 'foreign_key_violation', CONSTRAINT = 'principal_repayments_reverses_fkey';
    END IF;
    IF target.reverses_repayment_id IS NOT NULL THEN
      RAISE EXCEPTION 'a reversal cannot itself be reversed; record the repayment again'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'principal_repayments_reversal_of_reversal';
    END IF;
    IF NEW.amount_kobo <> -target.amount_kobo THEN
      RAISE EXCEPTION 'a reversal is for the whole repayment: % kobo, not %', target.amount_kobo, -NEW.amount_kobo
        USING ERRCODE = 'check_violation', CONSTRAINT = 'principal_repayments_reversal_amount';
    END IF;
    IF NEW.received_on < target.received_on THEN
      RAISE EXCEPTION 'a reversal is not dated before the repayment it reverses'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'principal_repayments_reversal_date';
    END IF;
    IF NOT EXISTS (
         SELECT 1 FROM organization_memberships m
           JOIN users u ON u.id = m.user_id
           JOIN organizations o ON o.id = m.organization_id
          WHERE m.user_id = NEW.recorded_by_user_id AND m.tenant_id = NEW.tenant_id
            AND m.organization_type = 'prudent' AND m.role = 'prudent_admin' AND m.status = 'active'
            AND m.effective_from <= now() AND (m.effective_to IS NULL OR m.effective_to > now())
            AND u.status = 'active' AND o.status = 'active') THEN
      RAISE EXCEPTION 'only an active Prudent administrator of this workspace reverses a repayment'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'principal_repayments_reversed_by_admin';
    END IF;
  END IF;

  SELECT COALESCE(SUM(amount_kobo), 0) INTO repaid FROM principal_repayments WHERE transaction_id = NEW.transaction_id;
  IF repaid + NEW.amount_kobo > capital THEN
    RAISE EXCEPTION 'repayment of % kobo exceeds outstanding principal of % kobo', NEW.amount_kobo, capital - repaid
      USING ERRCODE = 'check_violation', CONSTRAINT = 'principal_repayments_within_principal';
  END IF;
  RETURN NEW;
END
$$;

-- Parties see a reversal in a transaction's history, as they see the repayment it undoes.
ALTER POLICY "audit_read" ON audit_events
  USING (
    tenant_id = prudent_current_tenant()
    AND (
      prudent_current_org() IS NULL
      OR prudent_current_org_type() = 'prudent'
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
