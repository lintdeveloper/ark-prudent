-- Prudent Monitoring domain: organizations, users, memberships, transactions, investor access
-- grants and principal repayments (ADR-023).
-- Part 1 is generated from prisma/schema.prisma (prisma migrate diff).
-- Part 2 is hand-written: CHECKs, grants, record-level row-level security and the guards on money
-- and on investor access. Covered by tests/integration (monitoring-domain.int.spec.ts).

-- ============================================================================================
-- Part 1: tables (generated)
-- ============================================================================================


-- CreateTable
CREATE TABLE "organizations" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "kind" VARCHAR(10) NOT NULL,
    "name" VARCHAR(200) NOT NULL,
    "registration_number" VARCHAR(60),
    "country" CHAR(2) NOT NULL DEFAULT 'NG',
    "status" VARCHAR(20) NOT NULL DEFAULT 'active',
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "organizations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "users" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "subject" VARCHAR(128) NOT NULL,
    "display_name" VARCHAR(120) NOT NULL,
    "email" VARCHAR(254),
    "status" VARCHAR(20) NOT NULL DEFAULT 'active',
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "users_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "organization_memberships" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "organization_kind" VARCHAR(10) NOT NULL,
    "role" VARCHAR(30) NOT NULL,
    "status" VARCHAR(20) NOT NULL DEFAULT 'active',
    "effective_from" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "effective_to" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "organization_memberships_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "transactions" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "reference" VARCHAR(40) NOT NULL,
    "investee_org_id" UUID NOT NULL,
    "investee_org_kind" VARCHAR(10) NOT NULL DEFAULT 'INVESTEE',
    "investor_org_id" UUID NOT NULL,
    "investor_org_kind" VARCHAR(10) NOT NULL DEFAULT 'INVESTOR',
    "commodity" VARCHAR(60) NOT NULL,
    "unit" VARCHAR(20) NOT NULL DEFAULT 'tonne',
    "currency" CHAR(3) NOT NULL DEFAULT 'NGN',
    "capital_deployed_kobo" BIGINT NOT NULL,
    "expected_volume" DECIMAL(18,3) NOT NULL,
    "procurement_price_kobo" BIGINT NOT NULL,
    "projected_sale_price_kobo" BIGINT NOT NULL,
    "start_date" DATE NOT NULL,
    "maturity_date" DATE NOT NULL,
    "deviation_threshold_bps" INTEGER NOT NULL,
    "status" VARCHAR(20) NOT NULL DEFAULT 'active',
    "created_by_user_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "transactions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "transaction_access_grants" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "transaction_id" UUID NOT NULL,
    "investor_org_id" UUID NOT NULL,
    "investee_org_id" UUID NOT NULL,
    "agreement_reference" VARCHAR(80) NOT NULL,
    "effective_from" TIMESTAMPTZ(6) NOT NULL,
    "effective_to" TIMESTAMPTZ(6),
    "status" VARCHAR(20) NOT NULL DEFAULT 'active',
    "created_by_user_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "ended_by_user_id" UUID,
    "ended_at" TIMESTAMPTZ(6),
    "end_reason" VARCHAR(500),

    CONSTRAINT "transaction_access_grants_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "principal_repayments" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "transaction_id" UUID NOT NULL,
    "amount_kobo" BIGINT NOT NULL,
    "received_on" DATE NOT NULL,
    "reference" VARCHAR(80) NOT NULL,
    "recorded_by_user_id" UUID NOT NULL,
    "recorded_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "principal_repayments_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "organizations_tenant_id_name_key" ON "organizations"("tenant_id", "name");

-- CreateIndex
CREATE UNIQUE INDEX "organizations_id_kind_key" ON "organizations"("id", "kind");

-- CreateIndex
CREATE UNIQUE INDEX "users_tenant_id_subject_key" ON "users"("tenant_id", "subject");

-- CreateIndex
CREATE UNIQUE INDEX "organization_memberships_user_id_key" ON "organization_memberships"("user_id");

-- CreateIndex
CREATE INDEX "organization_memberships_organization_id_idx" ON "organization_memberships"("organization_id");

-- CreateIndex
CREATE INDEX "transactions_investee_org_id_idx" ON "transactions"("investee_org_id");

-- CreateIndex
CREATE INDEX "transactions_investor_org_id_idx" ON "transactions"("investor_org_id");

-- CreateIndex
CREATE UNIQUE INDEX "transactions_tenant_id_reference_key" ON "transactions"("tenant_id", "reference");

-- CreateIndex
CREATE UNIQUE INDEX "transactions_id_investor_org_id_investee_org_id_key" ON "transactions"("id", "investor_org_id", "investee_org_id");

-- CreateIndex
CREATE INDEX "transaction_access_grants_investor_org_id_idx" ON "transaction_access_grants"("investor_org_id");

-- CreateIndex
CREATE UNIQUE INDEX "transaction_access_grants_transaction_id_investor_org_id_key" ON "transaction_access_grants"("transaction_id", "investor_org_id");

-- CreateIndex
CREATE UNIQUE INDEX "principal_repayments_transaction_id_reference_key" ON "principal_repayments"("transaction_id", "reference");

-- AddForeignKey
ALTER TABLE "organizations" ADD CONSTRAINT "organizations_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "users" ADD CONSTRAINT "users_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "organization_memberships" ADD CONSTRAINT "organization_memberships_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "organization_memberships" ADD CONSTRAINT "organization_memberships_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "organization_memberships" ADD CONSTRAINT "organization_memberships_organization_id_organization_kind_fkey" FOREIGN KEY ("organization_id", "organization_kind") REFERENCES "organizations"("id", "kind") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_investee_org_id_investee_org_kind_fkey" FOREIGN KEY ("investee_org_id", "investee_org_kind") REFERENCES "organizations"("id", "kind") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_investor_org_id_investor_org_kind_fkey" FOREIGN KEY ("investor_org_id", "investor_org_kind") REFERENCES "organizations"("id", "kind") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_created_by_user_id_fkey" FOREIGN KEY ("created_by_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "transaction_access_grants" ADD CONSTRAINT "transaction_access_grants_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "transaction_access_grants" ADD CONSTRAINT "transaction_access_grants_transaction_id_investor_org_id_i_fkey" FOREIGN KEY ("transaction_id", "investor_org_id", "investee_org_id") REFERENCES "transactions"("id", "investor_org_id", "investee_org_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "transaction_access_grants" ADD CONSTRAINT "transaction_access_grants_created_by_user_id_fkey" FOREIGN KEY ("created_by_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "transaction_access_grants" ADD CONSTRAINT "transaction_access_grants_ended_by_user_id_fkey" FOREIGN KEY ("ended_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "principal_repayments" ADD CONSTRAINT "principal_repayments_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "principal_repayments" ADD CONSTRAINT "principal_repayments_transaction_id_fkey" FOREIGN KEY ("transaction_id") REFERENCES "transactions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "principal_repayments" ADD CONSTRAINT "principal_repayments_recorded_by_user_id_fkey" FOREIGN KEY ("recorded_by_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;



-- ============================================================================================
-- Part 2: invariants, grants, row-level security, guards (hand-written)
-- ============================================================================================

-- Value domains.
ALTER TABLE "organizations" ADD CONSTRAINT "organizations_kind_check" CHECK ("kind" IN ('PRUDENT', 'INVESTOR', 'INVESTEE'));
ALTER TABLE "organizations" ADD CONSTRAINT "organizations_status_check" CHECK ("status" IN ('active', 'suspended'));
ALTER TABLE "users" ADD CONSTRAINT "users_status_check" CHECK ("status" IN ('active', 'suspended'));
ALTER TABLE "organization_memberships" ADD CONSTRAINT "organization_memberships_status_check" CHECK ("status" IN ('active', 'suspended', 'ended'));
ALTER TABLE "organization_memberships" ADD CONSTRAINT "organization_memberships_effective_window" CHECK ("effective_to" IS NULL OR "effective_to" > "effective_from");
-- A role must fit the kind of organization it is held in: Prudent staff roles only inside Prudent,
-- `investor` only inside an investor, `investee` only inside an investee. organization_kind is
-- pinned to the organization's real kind by the composite foreign key.
ALTER TABLE "organization_memberships" ADD CONSTRAINT "organization_memberships_role_fits_kind" CHECK (
  ("organization_kind" = 'PRUDENT' AND "role" IN ('prudent_admin', 'prudent_analyst', 'prudent_verifier'))
  OR ("organization_kind" = 'INVESTOR' AND "role" = 'investor')
  OR ("organization_kind" = 'INVESTEE' AND "role" = 'investee'));

-- The investee and investor columns can only ever reference an organization of that kind.
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_investee_kind" CHECK ("investee_org_kind" = 'INVESTEE');
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_investor_kind" CHECK ("investor_org_kind" = 'INVESTOR');
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_capital_positive" CHECK ("capital_deployed_kobo" > 0);
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_volume_positive" CHECK ("expected_volume" > 0);
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_prices_positive" CHECK ("procurement_price_kobo" > 0 AND "projected_sale_price_kobo" > 0);
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_dates_ordered" CHECK ("maturity_date" >= "start_date");
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_threshold_range" CHECK ("deviation_threshold_bps" BETWEEN 0 AND 10000);
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_currency_code" CHECK ("currency" ~ '^[A-Z]{3}$');
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_status_check" CHECK ("status" IN ('active', 'closed'));

ALTER TABLE "transaction_access_grants" ADD CONSTRAINT "transaction_access_grants_status_check" CHECK ("status" IN ('active', 'ended'));
ALTER TABLE "transaction_access_grants" ADD CONSTRAINT "transaction_access_grants_effective_window" CHECK ("effective_to" IS NULL OR "effective_to" > "effective_from");
-- An ended grant records who ended it, when and why; an active one records none of that.
ALTER TABLE "transaction_access_grants" ADD CONSTRAINT "transaction_access_grants_end_recorded" CHECK (
  ("status" = 'ended') = ("ended_by_user_id" IS NOT NULL AND "ended_at" IS NOT NULL AND "end_reason" IS NOT NULL));

ALTER TABLE "principal_repayments" ADD CONSTRAINT "principal_repayments_amount_positive" CHECK ("amount_kobo" > 0);

-- Grants. prudent_app has no DELETE anywhere; repayments are insert-only. The worker gets nothing.
GRANT SELECT, INSERT, UPDATE ON "organizations", "users", "organization_memberships", "transactions",
  "transaction_access_grants" TO prudent_app;
GRANT SELECT, INSERT ON "principal_repayments" TO prudent_app;

-- ------------------------------------------------------------------------------------------
-- Row-level security.
--
-- Tenant isolation (app.tenant_id) is the outer boundary, as for every other table. Inside a
-- tenant, the transaction tables are ALSO scoped to the acting organization (app.organization_id),
-- which the API sets transaction-locally after resolving the caller's membership from the database:
--   * Prudent staff (organization kind PRUDENT) see the whole book;
--   * an investee sees transactions it owns;
--   * an investor sees transactions it holds an active, in-window access grant for.
-- Only Prudent can write. With no organization set, these tables show nothing (fail closed).
--
-- Limitation (ADR-023): app.organization_id is set by the application, so this layer guards against
-- application bugs (a missing WHERE clause), not against a compromised API that can set any value.
-- The service layer still scopes every query; RLS is the second line, not the only one.
-- ------------------------------------------------------------------------------------------
CREATE FUNCTION prudent_current_org() RETURNS uuid
  LANGUAGE sql STABLE
  AS $$ SELECT NULLIF(current_setting('app.organization_id', true), '')::uuid $$;

-- The acting organization's kind, only if it is active and in the current tenant.
CREATE FUNCTION prudent_current_org_kind() RETURNS text
  LANGUAGE sql STABLE
  AS $$ SELECT kind FROM organizations
         WHERE id = prudent_current_org() AND tenant_id = prudent_current_tenant() AND status = 'active' $$;

GRANT EXECUTE ON FUNCTION prudent_current_org(), prudent_current_org_kind() TO prudent_app;

ALTER TABLE "organizations" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "users" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "organization_memberships" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "transactions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "transaction_access_grants" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "principal_repayments" ENABLE ROW LEVEL SECURITY;

-- Directory tables: tenant-scoped only. Membership is resolved from them BEFORE an organization is
-- known; which organizations a caller may list is decided in the service layer.
CREATE POLICY tenant_isolation ON "organizations" TO prudent_app
  USING ("tenant_id" = prudent_current_tenant()) WITH CHECK ("tenant_id" = prudent_current_tenant());
CREATE POLICY tenant_isolation ON "users" TO prudent_app
  USING ("tenant_id" = prudent_current_tenant()) WITH CHECK ("tenant_id" = prudent_current_tenant());
CREATE POLICY tenant_isolation ON "organization_memberships" TO prudent_app
  USING ("tenant_id" = prudent_current_tenant()) WITH CHECK ("tenant_id" = prudent_current_tenant());

-- Grants reference no other RLS table, so the transactions policy below can read them without
-- policy recursion. investee_org_id is copied onto the grant (pinned by the composite foreign key)
-- so an investee can see who has access to its records without a join back to transactions.
CREATE POLICY record_access ON "transaction_access_grants" TO prudent_app
  USING ("tenant_id" = prudent_current_tenant() AND (
    prudent_current_org_kind() = 'PRUDENT'
    OR "investor_org_id" = prudent_current_org()
    OR "investee_org_id" = prudent_current_org()))
  WITH CHECK ("tenant_id" = prudent_current_tenant() AND prudent_current_org_kind() = 'PRUDENT');

CREATE POLICY record_access ON "transactions" TO prudent_app
  USING ("tenant_id" = prudent_current_tenant() AND (
    prudent_current_org_kind() = 'PRUDENT'
    OR ("investee_org_id" = prudent_current_org() AND prudent_current_org_kind() = 'INVESTEE')
    OR (prudent_current_org_kind() = 'INVESTOR' AND EXISTS (
      SELECT 1 FROM "transaction_access_grants" g
       WHERE g."transaction_id" = "transactions"."id"
         AND g."investor_org_id" = prudent_current_org()
         AND g."status" = 'active'
         AND g."effective_from" <= now()
         AND (g."effective_to" IS NULL OR g."effective_to" > now())))))
  WITH CHECK ("tenant_id" = prudent_current_tenant() AND prudent_current_org_kind() = 'PRUDENT');

-- A repayment is visible exactly when its transaction is.
CREATE POLICY record_access ON "principal_repayments" TO prudent_app
  USING ("tenant_id" = prudent_current_tenant() AND EXISTS (
    SELECT 1 FROM "transactions" t WHERE t."id" = "principal_repayments"."transaction_id"))
  WITH CHECK ("tenant_id" = prudent_current_tenant() AND prudent_current_org_kind() = 'PRUDENT');

-- ------------------------------------------------------------------------------------------
-- Guards on money and on investor access. Triggers, so they hold for EVERY writer (the owner
-- included), not just the API.
-- ------------------------------------------------------------------------------------------

-- Repayments can never exceed the principal deployed. The transaction row is locked FOR UPDATE, so
-- concurrent repayments on one transaction serialise and each sees the others' committed rows.
CREATE FUNCTION prudent_guard_principal_repayment() RETURNS trigger
  LANGUAGE plpgsql
  AS $$
DECLARE
  capital bigint;
  repaid bigint;
BEGIN
  SELECT capital_deployed_kobo INTO capital
    FROM transactions WHERE id = NEW.transaction_id AND tenant_id = NEW.tenant_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'repayment refers to a transaction that is not visible in this tenant'
      USING ERRCODE = 'foreign_key_violation';
  END IF;
  SELECT COALESCE(SUM(amount_kobo), 0) INTO repaid FROM principal_repayments WHERE transaction_id = NEW.transaction_id;
  IF repaid + NEW.amount_kobo > capital THEN
    RAISE EXCEPTION 'repayment of % kobo exceeds outstanding principal of % kobo', NEW.amount_kobo, capital - repaid
      USING ERRCODE = 'check_violation', CONSTRAINT = 'principal_repayments_within_principal';
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER principal_repayments_within_principal
  BEFORE INSERT ON "principal_repayments"
  FOR EACH ROW EXECUTE FUNCTION prudent_guard_principal_repayment();

-- The repayment ledger is append-only for every role; a correction is a new, explained entry.
CREATE FUNCTION prudent_refuse_ledger_mutation() RETURNS trigger
  LANGUAGE plpgsql
  AS $$
BEGIN
  RAISE EXCEPTION '% is append-only: % refused', TG_TABLE_NAME, TG_OP
    USING ERRCODE = 'insufficient_privilege';
END
$$;

CREATE TRIGGER principal_repayments_append_only
  BEFORE UPDATE OR DELETE ON "principal_repayments"
  FOR EACH ROW EXECUTE FUNCTION prudent_refuse_ledger_mutation();
CREATE TRIGGER principal_repayments_no_truncate
  BEFORE TRUNCATE ON "principal_repayments"
  FOR EACH STATEMENT EXECUTE FUNCTION prudent_refuse_ledger_mutation();

-- A transaction's parties never change (changing them would silently move investor access), and
-- its principal can never be cut below what has already been repaid.
CREATE FUNCTION prudent_guard_transaction_update() RETURNS trigger
  LANGUAGE plpgsql
  AS $$
DECLARE
  repaid bigint;
BEGIN
  IF NEW.investee_org_id <> OLD.investee_org_id OR NEW.investor_org_id <> OLD.investor_org_id
     OR NEW.tenant_id <> OLD.tenant_id THEN
    RAISE EXCEPTION 'a transaction''s investee, investor and tenant cannot change'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'transactions_parties_immutable';
  END IF;
  IF NEW.capital_deployed_kobo <> OLD.capital_deployed_kobo THEN
    SELECT COALESCE(SUM(amount_kobo), 0) INTO repaid FROM principal_repayments WHERE transaction_id = NEW.id;
    IF NEW.capital_deployed_kobo < repaid THEN
      RAISE EXCEPTION 'capital deployed cannot fall below principal already repaid'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'transactions_capital_covers_repaid';
    END IF;
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER transactions_guard_update
  BEFORE UPDATE ON "transactions"
  FOR EACH ROW EXECUTE FUNCTION prudent_guard_transaction_update();

-- Investor access is contractual (assessment section 3D). A grant's parties and agreement never
-- change; an ended grant stays ended; and a grant can be ended only when no principal is
-- outstanding, and only by Prudent staff. An investee therefore cannot revoke an investor's access
-- while the obligation is open, whatever path the write takes.
CREATE FUNCTION prudent_guard_access_grant_update() RETURNS trigger
  LANGUAGE plpgsql
  AS $$
DECLARE
  outstanding bigint;
BEGIN
  IF NEW.transaction_id <> OLD.transaction_id OR NEW.investor_org_id <> OLD.investor_org_id
     OR NEW.investee_org_id <> OLD.investee_org_id OR NEW.tenant_id <> OLD.tenant_id
     OR NEW.agreement_reference <> OLD.agreement_reference OR NEW.effective_from <> OLD.effective_from
     OR NEW.created_by_user_id <> OLD.created_by_user_id THEN
    RAISE EXCEPTION 'an access grant''s parties and agreement cannot change'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'access_grants_terms_immutable';
  END IF;
  IF OLD.status = 'ended' THEN
    RAISE EXCEPTION 'an ended access grant cannot change'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'access_grants_ended_is_final';
  END IF;
  IF NEW.status = 'ended' THEN
    SELECT t.capital_deployed_kobo - COALESCE((SELECT SUM(r.amount_kobo) FROM principal_repayments r
                                                WHERE r.transaction_id = t.id), 0)
      INTO outstanding
      FROM transactions t WHERE t.id = NEW.transaction_id FOR UPDATE;
    IF outstanding IS NULL OR outstanding > 0 THEN
      RAISE EXCEPTION 'investor access cannot end while principal is outstanding'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'access_grants_obligation_open';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM organization_memberships m
                    WHERE m.user_id = NEW.ended_by_user_id AND m.organization_kind = 'PRUDENT'
                      AND m.status = 'active') THEN
      RAISE EXCEPTION 'only Prudent staff can end investor access'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'access_grants_ended_by_prudent';
    END IF;
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER transaction_access_grants_guard_update
  BEFORE UPDATE ON "transaction_access_grants"
  FOR EACH ROW EXECUTE FUNCTION prudent_guard_access_grant_update();
