-- Foundation migration.
-- Part 1 is generated from prisma/schema.prisma (prisma migrate diff --from-empty).
-- Part 2 is hand-written: what Prisma's schema language cannot express (CHECKs, roles, grants,
-- row-level security, append-only triggers). Both parts are covered by tests/integration.

-- ============================================================================================
-- Part 1: tables (generated)
-- ============================================================================================

-- CreateTable
CREATE TABLE "tenants" (
    "id" UUID NOT NULL,
    "name" VARCHAR(200) NOT NULL,
    "status" VARCHAR(20) NOT NULL DEFAULT 'active',
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "tenants_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "idempotency_records" (
    "tenant_id" UUID NOT NULL,
    "key" VARCHAR(128) NOT NULL,
    "request_hash" VARCHAR(80) NOT NULL,
    "status" VARCHAR(20) NOT NULL,
    "response_status" INTEGER,
    "response_body" JSONB,
    "locked_until" TIMESTAMPTZ(6) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completed_at" TIMESTAMPTZ(6),

    CONSTRAINT "idempotency_records_pkey" PRIMARY KEY ("tenant_id","key")
);

-- CreateTable
CREATE TABLE "outbox_events" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "event_type" VARCHAR(120) NOT NULL,
    "schema_version" INTEGER NOT NULL,
    "envelope" JSONB NOT NULL,
    "status" VARCHAR(20) NOT NULL DEFAULT 'pending',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "available_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "locked_by" VARCHAR(100),
    "locked_until" TIMESTAMPTZ(6),
    "last_error" VARCHAR(1000),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "published_at" TIMESTAMPTZ(6),

    CONSTRAINT "outbox_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "inbox_receipts" (
    "consumer" VARCHAR(100) NOT NULL,
    "event_id" UUID NOT NULL,
    "processed_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "inbox_receipts_pkey" PRIMARY KEY ("consumer","event_id")
);

-- CreateTable
CREATE TABLE "evidence_chain_heads" (
    "tenant_id" UUID NOT NULL,
    "last_seq" BIGINT NOT NULL,
    "last_hash" VARCHAR(80) NOT NULL,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "evidence_chain_heads_pkey" PRIMARY KEY ("tenant_id")
);

-- CreateTable
CREATE TABLE "evidence_events" (
    "tenant_id" UUID NOT NULL,
    "seq" BIGINT NOT NULL,
    "id" UUID NOT NULL,
    "event_type" VARCHAR(120) NOT NULL,
    "payload" JSONB NOT NULL,
    "prev_hash" VARCHAR(80) NOT NULL,
    "hash" VARCHAR(80) NOT NULL,
    "recorded_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "evidence_events_pkey" PRIMARY KEY ("tenant_id","seq")
);

-- CreateIndex
CREATE INDEX "outbox_events_claimable_idx" ON "outbox_events"("status", "available_at");

-- CreateIndex
CREATE UNIQUE INDEX "evidence_events_id_key" ON "evidence_events"("id");

-- AddForeignKey
ALTER TABLE "idempotency_records" ADD CONSTRAINT "idempotency_records_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "outbox_events" ADD CONSTRAINT "outbox_events_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "evidence_chain_heads" ADD CONSTRAINT "evidence_chain_heads_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "evidence_events" ADD CONSTRAINT "evidence_events_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- ============================================================================================
-- Part 2: invariants, roles, row-level security (hand-written)
-- ============================================================================================

-- Value domains the application relies on, enforced where every writer passes.
ALTER TABLE "tenants" ADD CONSTRAINT "tenants_status_check" CHECK ("status" IN ('active', 'suspended'));
ALTER TABLE "idempotency_records" ADD CONSTRAINT "idempotency_records_status_check" CHECK ("status" IN ('in_progress', 'completed'));
ALTER TABLE "idempotency_records" ADD CONSTRAINT "idempotency_records_completed_has_response"
  CHECK (("status" = 'completed') = ("response_status" IS NOT NULL AND "completed_at" IS NOT NULL));
ALTER TABLE "outbox_events" ADD CONSTRAINT "outbox_events_status_check" CHECK ("status" IN ('pending', 'published', 'dead'));
ALTER TABLE "outbox_events" ADD CONSTRAINT "outbox_events_attempts_check" CHECK ("attempts" >= 0);
ALTER TABLE "evidence_events" ADD CONSTRAINT "evidence_events_seq_positive" CHECK ("seq" >= 1);
ALTER TABLE "evidence_chain_heads" ADD CONSTRAINT "evidence_chain_heads_seq_nonnegative" CHECK ("last_seq" >= 0);

-- Runtime roles. Created here only if infrastructure has not already created them (local
-- docker-compose creates them WITH a login and password before migrations run).
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'prudent_app') THEN
    CREATE ROLE prudent_app NOLOGIN NOBYPASSRLS;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'prudent_worker') THEN
    CREATE ROLE prudent_worker NOLOGIN NOBYPASSRLS;
  END IF;
END
$$;

GRANT USAGE ON SCHEMA public TO prudent_app, prudent_worker;

-- prudent_app (the API): tenant-scoped reads and writes. No DELETE anywhere.
GRANT SELECT, INSERT, UPDATE ON "tenants" TO prudent_app;
GRANT SELECT, INSERT, UPDATE ON "idempotency_records" TO prudent_app;
GRANT INSERT ON "outbox_events" TO prudent_app;
GRANT SELECT, INSERT, UPDATE ON "evidence_chain_heads" TO prudent_app;
GRANT SELECT, INSERT ON "evidence_events" TO prudent_app;

-- prudent_worker: relays the outbox across tenants and records consumer receipts. It cannot
-- write evidence or touch idempotency records.
GRANT SELECT, UPDATE ON "outbox_events" TO prudent_worker;
GRANT SELECT, INSERT ON "inbox_receipts" TO prudent_worker;
GRANT SELECT ON "evidence_events" TO prudent_worker;

-- Row-level security. The tenant comes from a TRANSACTION-LOCAL setting written by withTenantTx.
-- NULLIF: once a transaction-local setting has been used on a pooled connection it reads back as
-- '' (not NULL) afterwards; that must mean "no tenant" (zero rows), not a cast error.
CREATE FUNCTION prudent_current_tenant() RETURNS uuid
  LANGUAGE sql STABLE
  AS $$ SELECT NULLIF(current_setting('app.tenant_id', true), '')::uuid $$;
GRANT EXECUTE ON FUNCTION prudent_current_tenant() TO prudent_app, prudent_worker;

ALTER TABLE "tenants" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "idempotency_records" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "outbox_events" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "evidence_chain_heads" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "evidence_events" ENABLE ROW LEVEL SECURITY;

CREATE POLICY tenant_isolation ON "tenants" TO prudent_app
  USING ("id" = prudent_current_tenant()) WITH CHECK ("id" = prudent_current_tenant());
CREATE POLICY tenant_isolation ON "idempotency_records" TO prudent_app
  USING ("tenant_id" = prudent_current_tenant()) WITH CHECK ("tenant_id" = prudent_current_tenant());
CREATE POLICY tenant_isolation ON "outbox_events" TO prudent_app
  USING ("tenant_id" = prudent_current_tenant()) WITH CHECK ("tenant_id" = prudent_current_tenant());
CREATE POLICY tenant_isolation ON "evidence_chain_heads" TO prudent_app
  USING ("tenant_id" = prudent_current_tenant()) WITH CHECK ("tenant_id" = prudent_current_tenant());
CREATE POLICY tenant_isolation ON "evidence_events" TO prudent_app
  USING ("tenant_id" = prudent_current_tenant()) WITH CHECK ("tenant_id" = prudent_current_tenant());

-- The worker is a cross-tenant system process for the outbox and (later) evidence sealing.
CREATE POLICY worker_relay ON "outbox_events" TO prudent_worker USING (true) WITH CHECK (true);
CREATE POLICY worker_read ON "evidence_events" FOR SELECT TO prudent_worker USING (true);

-- Evidence is append-only for EVERY role, the owner included: grants stop the runtime roles, and
-- these triggers stop anyone who holds broader privileges. Erasure of personal data is done by
-- crypto-shredding (later milestone), never by editing the chain.
CREATE FUNCTION prudent_refuse_evidence_mutation() RETURNS trigger
  LANGUAGE plpgsql
  AS $$
BEGIN
  RAISE EXCEPTION 'evidence_events is append-only: % refused', TG_OP
    USING ERRCODE = 'insufficient_privilege';
END
$$;

CREATE TRIGGER evidence_events_append_only
  BEFORE UPDATE OR DELETE ON "evidence_events"
  FOR EACH ROW EXECUTE FUNCTION prudent_refuse_evidence_mutation();

CREATE TRIGGER evidence_events_no_truncate
  BEFORE TRUNCATE ON "evidence_events"
  FOR EACH STATEMENT EXECUTE FUNCTION prudent_refuse_evidence_mutation();
