import { digestOf } from '@ark-prudent/contracts';
import type { TenantScope, Tx } from './tenant-scope';

export const EVIDENCE_GENESIS_HASH = `sha256:${'0'.repeat(64)}`;
const RECORD_VERSION = 1;

export type EvidenceRecord = {
  tenantId: string;
  seq: bigint;
  id: string;
  eventType: string;
  payload: Record<string, unknown>;
  recordedAt: Date;
  prevHash: string;
  hash: string;
};

/** The hash that links a record to its predecessor. Pure, so a verifier can recompute it offline. */
export function computeEvidenceHash(r: Omit<EvidenceRecord, 'hash'>): string {
  return digestOf({
    v: RECORD_VERSION,
    tenantId: r.tenantId,
    seq: r.seq.toString(),
    id: r.id,
    eventType: r.eventType,
    payload: r.payload,
    recordedAt: r.recordedAt.toISOString(),
    prevHash: r.prevHash,
  });
}

export type ChainVerification = { ok: true; length: number } | { ok: false; seq: bigint; reason: string };

/** Verify a tenant's records in seq order: contiguous from 1, each linked and each hash recomputable. */
export function verifyEvidenceChain(records: readonly EvidenceRecord[]): ChainVerification {
  let expectedPrev = EVIDENCE_GENESIS_HASH;
  let expectedSeq = 1n;
  for (const r of records) {
    if (r.seq !== expectedSeq) return { ok: false, seq: r.seq, reason: `gap: expected seq ${expectedSeq}` };
    if (r.prevHash !== expectedPrev) return { ok: false, seq: r.seq, reason: 'prev_hash does not link' };
    if (computeEvidenceHash(r) !== r.hash)
      return { ok: false, seq: r.seq, reason: 'hash does not match content' };
    expectedPrev = r.hash;
    expectedSeq += 1n;
  }
  return { ok: true, length: records.length };
}

/**
 * Append an evidence record to the tenant's hash chain, inside the caller's transaction, so the
 * evidence commits or rolls back WITH the state change it describes. Never written after commit,
 * never through the outbox: evidence that can be lost is not evidence.
 *
 * The chain head row is locked FOR UPDATE, which serialises appends per tenant and keeps `seq`
 * gap-free. Other tenants are unaffected.
 */
export async function appendEvidence(
  tx: Tx,
  scope: TenantScope,
  input: { id: string; eventType: string; payload: Record<string, unknown>; recordedAt?: Date },
): Promise<EvidenceRecord> {
  await tx.$executeRaw`
    INSERT INTO evidence_chain_heads (tenant_id, last_seq, last_hash)
    VALUES (${scope.tenantId}::uuid, 0, ${EVIDENCE_GENESIS_HASH})
    ON CONFLICT (tenant_id) DO NOTHING`;
  const [head] = await tx.$queryRaw<{ last_seq: bigint; last_hash: string }[]>`
    SELECT last_seq, last_hash FROM evidence_chain_heads WHERE tenant_id = ${scope.tenantId}::uuid FOR UPDATE`;
  if (!head) throw new Error('evidence chain head not visible: is the transaction tenant-scoped?');

  // Millisecond precision: what JavaScript holds is exactly what timestamptz stores and returns,
  // so the hash recomputed from the stored row matches.
  const unhashed = {
    tenantId: scope.tenantId,
    seq: BigInt(head.last_seq) + 1n,
    id: input.id,
    eventType: input.eventType,
    payload: input.payload,
    recordedAt: new Date(Math.floor((input.recordedAt ?? new Date()).getTime())),
    prevHash: head.last_hash,
  };
  const record: EvidenceRecord = { ...unhashed, hash: computeEvidenceHash(unhashed) };

  await tx.$executeRaw`
    INSERT INTO evidence_events (tenant_id, seq, id, event_type, payload, prev_hash, hash, recorded_at)
    VALUES (${record.tenantId}::uuid, ${record.seq}, ${record.id}::uuid, ${record.eventType},
            ${JSON.stringify(record.payload)}::jsonb, ${record.prevHash}, ${record.hash}, ${record.recordedAt})`;
  await tx.$executeRaw`
    UPDATE evidence_chain_heads SET last_seq = ${record.seq}, last_hash = ${record.hash}, updated_at = now()
     WHERE tenant_id = ${scope.tenantId}::uuid`;
  return record;
}

/** Read a tenant's chain in order (for verification and export). */
export async function readEvidenceChain(tx: Tx, scope: TenantScope): Promise<EvidenceRecord[]> {
  const rows = await tx.$queryRaw<
    {
      tenant_id: string;
      seq: bigint;
      id: string;
      event_type: string;
      payload: Record<string, unknown>;
      prev_hash: string;
      hash: string;
      recorded_at: Date;
    }[]
  >`
    SELECT tenant_id::text, seq, id::text, event_type, payload, prev_hash, hash, recorded_at
      FROM evidence_events WHERE tenant_id = ${scope.tenantId}::uuid ORDER BY seq`;
  return rows.map((r) => ({
    tenantId: r.tenant_id,
    seq: BigInt(r.seq),
    id: r.id,
    eventType: r.event_type,
    payload: r.payload,
    prevHash: r.prev_hash,
    hash: r.hash,
    recordedAt: r.recorded_at,
  }));
}
