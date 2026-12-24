-- Rename the hash-chained audit trail from evidence_* to audit_* (ADR-010).
--
-- In Prudent Monitoring, "evidence" means the documents, photographs and inspection reports attached
-- to a monitoring exercise. The append-only hash chain is the AUDIT TRAIL, so it is renamed before
-- the monitoring-evidence model is added and the two can never share a name.
--
-- Additive: the foundation migration is not edited. Renames keep data, grants, RLS policies and
-- triggers attached; constraint, index and trigger names are renamed so they match the tables.

ALTER TABLE "evidence_events" RENAME TO "audit_events";
ALTER TABLE "evidence_chain_heads" RENAME TO "audit_chain_heads";

ALTER TABLE "audit_events" RENAME CONSTRAINT "evidence_events_pkey" TO "audit_events_pkey";
ALTER TABLE "audit_events" RENAME CONSTRAINT "evidence_events_tenant_id_fkey" TO "audit_events_tenant_id_fkey";
ALTER TABLE "audit_events" RENAME CONSTRAINT "evidence_events_seq_positive" TO "audit_events_seq_positive";
ALTER INDEX "evidence_events_id_key" RENAME TO "audit_events_id_key";

ALTER TABLE "audit_chain_heads" RENAME CONSTRAINT "evidence_chain_heads_pkey" TO "audit_chain_heads_pkey";
ALTER TABLE "audit_chain_heads" RENAME CONSTRAINT "evidence_chain_heads_tenant_id_fkey" TO "audit_chain_heads_tenant_id_fkey";
ALTER TABLE "audit_chain_heads" RENAME CONSTRAINT "evidence_chain_heads_seq_nonnegative" TO "audit_chain_heads_seq_nonnegative";

ALTER TRIGGER "evidence_events_append_only" ON "audit_events" RENAME TO "audit_events_append_only";
ALTER TRIGGER "evidence_events_no_truncate" ON "audit_events" RENAME TO "audit_events_no_truncate";

ALTER FUNCTION prudent_refuse_evidence_mutation() RENAME TO prudent_refuse_audit_mutation;
CREATE OR REPLACE FUNCTION prudent_refuse_audit_mutation() RETURNS trigger
  LANGUAGE plpgsql
  AS $$
BEGIN
  RAISE EXCEPTION 'audit_events is append-only: % refused', TG_OP
    USING ERRCODE = 'insufficient_privilege';
END
$$;
