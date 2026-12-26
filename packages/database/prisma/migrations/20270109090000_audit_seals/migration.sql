-- S1/session-36 (ARK-40, ADR-039): seals over the audit hash chain.
--
-- A seal is a tenant's chain head (seq, hash) at a moment, signed with an Ed25519 key held only by
-- the worker. The chain proves the records agree with each other; a seal proves the sealed records
-- are the ones that were written, against anyone able to rewrite the tables and recompute the chain.
-- The database never sees the private key and cannot check a signature: it stores seals, refuses one
-- that does not match the stored record, and keeps them append-only.
BEGIN;

CREATE TABLE "audit_seals" (
  "tenant_id" UUID NOT NULL,
  "seq"       BIGINT NOT NULL,
  "hash"      VARCHAR(80) NOT NULL,
  "sealed_at" TIMESTAMPTZ(3) NOT NULL,
  "key_id"    VARCHAR(64) NOT NULL,
  "signature" VARCHAR(200) NOT NULL,
  CONSTRAINT "audit_seals_pkey" PRIMARY KEY ("tenant_id", "seq"),
  CONSTRAINT "audit_seals_seq_positive" CHECK ("seq" >= 1),
  CONSTRAINT "audit_seals_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE FUNCTION prudent_refuse_audit_seal_mutation() RETURNS trigger
  LANGUAGE plpgsql
  AS $$
BEGIN
  RAISE EXCEPTION 'audit_seals is append-only: % refused', TG_OP
    USING ERRCODE = 'insufficient_privilege';
END
$$;
CREATE TRIGGER "audit_seals_append_only" BEFORE UPDATE OR DELETE ON "audit_seals"
  FOR EACH ROW EXECUTE FUNCTION prudent_refuse_audit_seal_mutation();
CREATE TRIGGER "audit_seals_no_truncate" BEFORE TRUNCATE ON "audit_seals"
  FOR EACH STATEMENT EXECUTE FUNCTION prudent_refuse_audit_seal_mutation();

-- Read by a Prudent administrator verifying the trail, in their tenant. Nobody writes it directly.
ALTER TABLE "audit_seals" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "audit_seals_read" ON "audit_seals" FOR SELECT TO prudent_app
  USING ("tenant_id" = prudent_current_tenant() AND prudent_current_org_type() = 'prudent');
GRANT SELECT ON "audit_seals" TO prudent_app;

-- The worker's whole access: which heads are ahead of their last seal, and storing a seal.
CREATE FUNCTION prudent_audit_heads_to_seal(p_limit integer)
RETURNS TABLE (tenant_id uuid, last_seq bigint, last_hash varchar)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF p_limit IS NULL OR p_limit < 1 OR p_limit > 1000 THEN
    RAISE EXCEPTION 'prudent_audit_heads_to_seal: limit must be between 1 and 1000' USING ERRCODE = '22023';
  END IF;
  RETURN QUERY
    SELECT h.tenant_id, h.last_seq, h.last_hash
      FROM audit_chain_heads h
     WHERE h.last_seq > COALESCE((SELECT max(s.seq) FROM audit_seals s WHERE s.tenant_id = h.tenant_id), 0)
     ORDER BY h.updated_at
     LIMIT p_limit;
END
$$;

CREATE FUNCTION prudent_record_audit_seal(
  p_tenant uuid, p_seq bigint, p_hash varchar, p_sealed_at timestamptz, p_key_id varchar, p_signature varchar)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  stored integer;
BEGIN
  -- A seal attests the record as stored: one naming a record that does not exist, or a hash it
  -- does not have, would make a later verification fail for no tampering at all.
  IF NOT EXISTS (SELECT 1 FROM audit_events e WHERE e.tenant_id = p_tenant AND e.seq = p_seq AND e.hash = p_hash) THEN
    RAISE EXCEPTION 'prudent_record_audit_seal: no audit record % with that hash in this tenant', p_seq
      USING ERRCODE = '23514';
  END IF;
  INSERT INTO audit_seals (tenant_id, seq, hash, sealed_at, key_id, signature)
  VALUES (p_tenant, p_seq, p_hash, p_sealed_at, p_key_id, p_signature)
  ON CONFLICT (tenant_id, seq) DO NOTHING;
  GET DIAGNOSTICS stored = ROW_COUNT;
  RETURN stored = 1;
END
$$;

REVOKE ALL ON FUNCTION prudent_audit_heads_to_seal(integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION prudent_record_audit_seal(uuid, bigint, varchar, timestamptz, varchar, varchar) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION prudent_audit_heads_to_seal(integer) TO prudent_worker;
GRANT EXECUTE ON FUNCTION prudent_record_audit_seal(uuid, bigint, varchar, timestamptz, varchar, varchar) TO prudent_worker;

COMMIT;
