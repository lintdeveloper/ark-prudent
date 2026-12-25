-- S1/session-15 (ADR-031): organization profiles, their lifecycle, and who may read and change them.
-- One transaction: Prisma does not wrap a migration in one.
BEGIN;

-- Pre-flight. registration_number has existed since the foundation but nothing ever set it; it now
-- means "the CAC number for registration_type", and a number with no type cannot be classified.
DO $$
DECLARE n integer;
BEGIN
  SELECT count(*) INTO n FROM "organizations" WHERE "registration_number" IS NOT NULL;
  IF n > 0 THEN
    RAISE EXCEPTION '% organization(s) have a registration number with no registration type. Clear or classify them before deploying.', n
      USING ERRCODE = 'check_violation';
  END IF;
END
$$;

-- Trigram similarity, for the "is this the same company?" warning when one is created.
CREATE EXTENSION IF NOT EXISTS pg_trgm;

-- ------------------------------------------------------------------------------------------
-- Profile. No personal identifiers: no BVN, NIN, director IDs or bank details (CBN BVN
-- framework 1.7 and 1.9; NDPA 2023 s.24(1)(c)). Verification is recorded as an outcome only.
-- ------------------------------------------------------------------------------------------
ALTER TABLE "organizations"
  ADD COLUMN "trading_name" VARCHAR(200),
  ADD COLUMN "registration_type" VARCHAR(4),
  ADD COLUMN "tax_id" VARCHAR(40),
  ADD COLUMN "address" VARCHAR(500),
  ADD COLUMN "contact_name" VARCHAR(160),
  ADD COLUMN "contact_email" VARCHAR(254),
  ADD COLUMN "contact_phone" VARCHAR(30),
  ADD COLUMN "commodities" VARCHAR(60)[] NOT NULL DEFAULT '{}',
  ADD COLUMN "verified_at" TIMESTAMPTZ(6),
  ADD COLUMN "verified_by_user_id" UUID,
  ADD COLUMN "verification_reference" VARCHAR(120),
  ADD COLUMN "created_by_user_id" UUID,
  ADD COLUMN "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now();
ALTER TABLE "organizations" ALTER COLUMN "registration_number" TYPE VARCHAR(8);

ALTER TABLE "organizations" ADD CONSTRAINT "organizations_verified_by_user_id_fkey"
  FOREIGN KEY ("verified_by_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "organizations" ADD CONSTRAINT "organizations_created_by_user_id_fkey"
  FOREIGN KEY ("created_by_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "organizations" DROP CONSTRAINT "organizations_status_check";
ALTER TABLE "organizations"
  ADD CONSTRAINT "organizations_status_check" CHECK ("status" IN ('active', 'suspended', 'archived')),
  -- Prudent is the monitor: suspending or archiving it would lock out the only writer.
  ADD CONSTRAINT "organizations_prudent_active" CHECK ("type" <> 'prudent' OR "status" = 'active'),
  ADD CONSTRAINT "organizations_country" CHECK ("country" ~ '^[A-Z]{2}$'),
  ADD CONSTRAINT "organizations_name_not_blank" CHECK (length(btrim("name")) > 0),
  ADD CONSTRAINT "organizations_trading_name_not_blank" CHECK ("trading_name" IS NULL OR length(btrim("trading_name")) > 0),
  -- A CAC registration is a type and a number together: RC, BN and IT numbers overlap, so a number
  -- alone identifies nothing. Digits only, as the register prints them without the prefix.
  ADD CONSTRAINT "organizations_registration_pair" CHECK (("registration_type" IS NULL) = ("registration_number" IS NULL)),
  ADD CONSTRAINT "organizations_registration_type" CHECK ("registration_type" IN ('RC', 'BN', 'IT', 'LLP', 'LP')),
  ADD CONSTRAINT "organizations_registration_number" CHECK ("registration_number" ~ '^[0-9]{1,8}$'),
  ADD CONSTRAINT "organizations_registration_is_nigerian" CHECK ("registration_type" IS NULL OR "country" = 'NG'),
  ADD CONSTRAINT "organizations_tax_id_not_blank" CHECK ("tax_id" IS NULL OR length(btrim("tax_id")) > 0),
  ADD CONSTRAINT "organizations_address_not_blank" CHECK ("address" IS NULL OR length(btrim("address")) > 0),
  ADD CONSTRAINT "organizations_contact_name_not_blank" CHECK ("contact_name" IS NULL OR length(btrim("contact_name")) > 0),
  ADD CONSTRAINT "organizations_contact_email" CHECK ("contact_email" IS NULL OR "contact_email" ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  ADD CONSTRAINT "organizations_contact_phone" CHECK ("contact_phone" IS NULL OR "contact_phone" ~ '^\+?[0-9][0-9 ()-]{6,28}$'),
  -- Only an investee trades commodities.
  ADD CONSTRAINT "organizations_commodities_investee_only" CHECK ("type" = 'investee' OR cardinality("commodities") = 0),
  ADD CONSTRAINT "organizations_verification_fields" CHECK (
    ("verified_at" IS NULL) = ("verified_by_user_id" IS NULL)
    AND ("verified_at" IS NULL) = ("verification_reference" IS NULL)
    AND ("verification_reference" IS NULL OR length(btrim("verification_reference")) > 0));

-- One company, one record: the same CAC registration twice in a workspace is refused outright.
CREATE UNIQUE INDEX "organizations_registration_key"
  ON "organizations" ("tenant_id", "country", "registration_type", "registration_number")
  WHERE "registration_number" IS NOT NULL;

-- ------------------------------------------------------------------------------------------
-- Lifecycle and who may change what (a trigger, so it holds for every writer)
-- ------------------------------------------------------------------------------------------
CREATE FUNCTION prudent_guard_organization() RETURNS trigger
  LANGUAGE plpgsql
  AS $$
BEGIN
  IF (NEW.id, NEW.tenant_id, NEW.type, NEW.created_at, NEW.created_by_user_id)
     IS DISTINCT FROM (OLD.id, OLD.tenant_id, OLD.type, OLD.created_at, OLD.created_by_user_id) THEN
    RAISE EXCEPTION 'an organization''s identity and type never change' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF OLD.status = 'archived' THEN
    RAISE EXCEPTION 'an archived organization never changes' USING ERRCODE = 'check_violation';
  END IF;

  -- A member of an investor or investee keeps its own contact details current (NDPA s.24(1)(e));
  -- everything else about the organization is Prudent's record. Without an organization in the
  -- session (migrations, operators) this does not apply; RLS already refuses the app role there.
  IF prudent_current_org() IS NOT NULL AND prudent_current_org_type() IS DISTINCT FROM 'prudent' THEN
    IF (NEW.name, NEW.trading_name, NEW.registration_type, NEW.registration_number, NEW.country, NEW.tax_id,
        NEW.address, NEW.commodities, NEW.status, NEW.verified_at, NEW.verified_by_user_id, NEW.verification_reference)
       IS DISTINCT FROM
       (OLD.name, OLD.trading_name, OLD.registration_type, OLD.registration_number, OLD.country, OLD.tax_id,
        OLD.address, OLD.commodities, OLD.status, OLD.verified_at, OLD.verified_by_user_id, OLD.verification_reference) THEN
      RAISE EXCEPTION 'only Prudent changes an organization''s profile; its members change its contact details'
        USING ERRCODE = 'insufficient_privilege';
    END IF;
  END IF;

  -- Archived is read-only for good, so nothing it is party to may still be owed.
  IF NEW.status = 'archived' AND EXISTS (
       SELECT 1 FROM transactions t
        WHERE (t.investee_org_id = NEW.id OR t.investor_org_id = NEW.id)
          AND t.capital_deployed_kobo > (SELECT COALESCE(SUM(r.amount_kobo), 0)
                                           FROM principal_repayments r WHERE r.transaction_id = t.id)) THEN
    RAISE EXCEPTION 'an organization with principal outstanding cannot be archived' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER organizations_guard
  BEFORE UPDATE ON "organizations"
  FOR EACH ROW EXECUTE FUNCTION prudent_guard_organization();
CREATE TRIGGER organizations_no_delete
  BEFORE DELETE ON "organizations"
  FOR EACH ROW EXECUTE FUNCTION prudent_refuse_ledger_mutation();
CREATE TRIGGER organizations_no_truncate
  BEFORE TRUNCATE ON "organizations"
  FOR EACH STATEMENT EXECUTE FUNCTION prudent_refuse_ledger_mutation();

-- A new transaction names active parties only (the API checks first; this holds for any writer).
CREATE FUNCTION prudent_guard_transaction_insert() RETURNS trigger
  LANGUAGE plpgsql
  AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM organizations o
              WHERE o.id IN (NEW.investee_org_id, NEW.investor_org_id) AND o.status <> 'active') THEN
    RAISE EXCEPTION 'a transaction is opened only between active organizations' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER transactions_guard_insert
  BEFORE INSERT ON "transactions"
  FOR EACH ROW EXECUTE FUNCTION prudent_guard_transaction_insert();

-- ------------------------------------------------------------------------------------------
-- Access. Reading was tenant-wide in the database (the API narrowed it), so Investor B could read
-- Investor A's record at the database level. Now: Prudent reads every organization; anyone reads
-- Prudent's record, their own, and their counterparties on transactions they can see.
-- ------------------------------------------------------------------------------------------
-- The caller's organization type is read under the policy below, which itself asks for the type:
-- run the lookup as the owner (it reads only the caller's own row, so it reveals nothing).
CREATE OR REPLACE FUNCTION prudent_current_org_type() RETURNS text
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$ SELECT "type" FROM organizations
         WHERE id = prudent_current_org() AND tenant_id = prudent_current_tenant() AND status = 'active' $$;

DROP POLICY tenant_read ON "organizations";
DROP POLICY prudent_update ON "organizations";
CREATE POLICY record_read ON "organizations" FOR SELECT TO prudent_app
  USING ("tenant_id" = prudent_current_tenant() AND (
    prudent_current_org_type() = 'prudent'
    OR "type" = 'prudent'
    OR "id" = prudent_current_org()
    OR EXISTS (SELECT 1 FROM "transactions" t
                WHERE t."investee_org_id" = "organizations"."id" OR t."investor_org_id" = "organizations"."id")));
CREATE POLICY record_update ON "organizations" FOR UPDATE TO prudent_app
  USING ("tenant_id" = prudent_current_tenant()
         AND (prudent_current_org_type() = 'prudent' OR "id" = prudent_current_org()))
  WITH CHECK ("tenant_id" = prudent_current_tenant()
              AND (prudent_current_org_type() = 'prudent' OR "id" = prudent_current_org()));

COMMIT;
