import { type KeyObject, createHash, createPrivateKey, createPublicKey, sign, verify } from 'node:crypto';
import { canonicalJson } from '@ark-prudent/contracts';
import type { AuditRecord } from './audit-trail';
import type { TenantScope, Tx } from './tenant-scope';

/**
 * Sealing the audit trail (ARK-40, ADR-039).
 *
 * The hash chain (ADR-010) proves the stored records are consistent with each other. It cannot prove
 * they are the records that were written: anyone who can write the tables as their owner (disable
 * the append-only triggers, edit a record, recompute every later hash and the head) leaves a chain
 * that verifies perfectly. A seal is the chain head at a moment, signed with an Ed25519 key that is
 * never in the database. Verification needs only the public key; a rewrite of any sealed record
 * then fails, because the forger cannot sign the rewritten head.
 */
export const AUDIT_SEAL_VERSION = 1;
/** The domain tag every seal message starts with, so a seal signature is never valid as any other. */
export const AUDIT_SEAL_DOMAIN = 'ark-prudent/audit-seal/v1\n';

/**
 * The DEVELOPMENT seal key: derived from a published constant, so it is no secret and nothing about
 * it is committed. Development and test default to it, so every local seal (the tests', the local
 * worker's) is one the local API can check; staging and production refuse it by id. Without a
 * shared default, each test run sealed the shared local database with a key it then threw away,
 * leaving append-only seals nothing could ever verify.
 */
export function developmentAuditSealKey(): { privateKey: string; publicKey: string; keyId: string } {
  const seed = createHash('sha256').update('ark-prudent/audit-seal/development-only').digest();
  const pkcs8 = Buffer.concat([Buffer.from('302e020100300506032b657004220420', 'hex'), seed]);
  const key = createPrivateKey({ key: pkcs8, format: 'der', type: 'pkcs8' });
  const pub = createPublicKey(key);
  return {
    privateKey: pkcs8.toString('base64'),
    publicKey: (pub.export({ type: 'spki', format: 'der' }) as Buffer).toString('base64'),
    keyId: auditSealKeyId(pub),
  };
}

export type AuditSeal = {
  tenantId: string;
  seq: bigint;
  hash: string;
  sealedAt: Date;
  keyId: string;
  signature: string;
};

/** The exact bytes signed: a domain tag, then the canonical JSON of what the seal attests. */
export function auditSealMessage(s: Omit<AuditSeal, 'signature'>): Buffer {
  return Buffer.from(
    AUDIT_SEAL_DOMAIN +
      canonicalJson({
        v: AUDIT_SEAL_VERSION,
        tenantId: s.tenantId,
        seq: s.seq.toString(),
        hash: s.hash,
        sealedAt: s.sealedAt.toISOString(),
        keyId: s.keyId,
      }),
  );
}

/** A key's id is its fingerprint, so an id can never be paired with the wrong key. */
export function auditSealKeyId(publicKey: KeyObject): string {
  const der = publicKey.export({ type: 'spki', format: 'der' });
  return `ed25519:${createHash('sha256').update(der).digest('hex').slice(0, 16)}`;
}

/** The private key from its configured form: base64 of the PKCS#8 DER. */
export function parseAuditSealPrivateKey(base64: string): KeyObject {
  const key = createPrivateKey({ key: Buffer.from(base64.trim(), 'base64'), format: 'der', type: 'pkcs8' });
  if (key.asymmetricKeyType !== 'ed25519') throw new Error('AUDIT_SEAL_PRIVATE_KEY is not an Ed25519 key');
  return key;
}

/** Public keys from their configured form: base64 SPKI DER, comma-separated (rotation keeps the old). */
export function parseAuditSealPublicKeys(list: string): Map<string, KeyObject> {
  const keys = new Map<string, KeyObject>();
  for (const item of list
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)) {
    const key = createPublicKey({ key: Buffer.from(item, 'base64'), format: 'der', type: 'spki' });
    if (key.asymmetricKeyType !== 'ed25519')
      throw new Error('AUDIT_SEAL_PUBLIC_KEYS holds a key that is not Ed25519');
    keys.set(auditSealKeyId(key), key);
  }
  return keys;
}

export function signAuditSeal(
  unsigned: Omit<AuditSeal, 'keyId' | 'signature'>,
  privateKey: KeyObject,
): AuditSeal {
  const withKey = {
    ...unsigned,
    sealedAt: new Date(Math.floor(unsigned.sealedAt.getTime())),
    keyId: auditSealKeyId(createPublicKey(privateKey)),
  };
  return { ...withKey, signature: sign(null, auditSealMessage(withKey), privateKey).toString('base64url') };
}

export type SealVerification =
  | { ok: true; seals: number; sealedThrough: bigint | null; sealedAt: Date | null }
  | { ok: false; seq: bigint; reason: string };

/**
 * Check every seal against the records: each is signed by a known key, and the record at its seq
 * still has the hash it sealed. `records` must already have passed verifyAuditTrail (contiguous from
 * 1), so records[seq - 1] is the record at seq.
 */
export function verifyAuditSeals(
  records: readonly AuditRecord[],
  seals: readonly AuditSeal[],
  publicKeys: ReadonlyMap<string, KeyObject>,
): SealVerification {
  let last: AuditSeal | null = null;
  for (const s of [...seals].sort((a, b) => (a.seq < b.seq ? -1 : a.seq > b.seq ? 1 : 0))) {
    const key = publicKeys.get(s.keyId);
    if (!key) return { ok: false, seq: s.seq, reason: `sealed by a key that is not configured (${s.keyId})` };
    let valid: boolean;
    try {
      valid = verify(null, auditSealMessage(s), key, Buffer.from(s.signature, 'base64url'));
    } catch {
      valid = false;
    }
    if (!valid) return { ok: false, seq: s.seq, reason: 'the seal signature does not verify' };
    const record = records[Number(s.seq) - 1];
    if (!record || record.seq !== s.seq)
      return { ok: false, seq: s.seq, reason: 'a sealed record is missing' };
    if (record.hash !== s.hash)
      return { ok: false, seq: s.seq, reason: 'the record differs from what was sealed' };
    last = s;
  }
  return {
    ok: true,
    seals: seals.length,
    sealedThrough: last?.seq ?? null,
    sealedAt: last?.sealedAt ?? null,
  };
}

/** A tenant's seals, oldest first. */
export async function readAuditSeals(tx: Tx, scope: TenantScope): Promise<AuditSeal[]> {
  const rows = await tx.$queryRaw<
    { tenant_id: string; seq: bigint; hash: string; sealed_at: Date; key_id: string; signature: string }[]
  >`
    SELECT tenant_id::text, seq, hash, sealed_at, key_id, signature
      FROM audit_seals WHERE tenant_id = ${scope.tenantId}::uuid ORDER BY seq`;
  return rows.map((r) => ({
    tenantId: r.tenant_id,
    seq: BigInt(r.seq),
    hash: r.hash,
    sealedAt: r.sealed_at,
    keyId: r.key_id,
    signature: r.signature,
  }));
}

/** Chain heads not yet sealed, across tenants (the worker's view, through a narrow function). */
export async function auditHeadsToSeal(
  db: { $queryRaw: Tx['$queryRaw'] },
  limit: number,
): Promise<{ tenantId: string; seq: bigint; hash: string }[]> {
  const rows = await db.$queryRaw<{ tenant_id: string; last_seq: bigint; last_hash: string }[]>`
    SELECT tenant_id::text, last_seq, last_hash FROM prudent_audit_heads_to_seal(${limit}::int)`;
  return rows.map((r) => ({ tenantId: r.tenant_id, seq: BigInt(r.last_seq), hash: r.last_hash }));
}

/** Store a seal. The database refuses one whose hash is not the record's; false if already sealed. */
export async function recordAuditSeal(db: { $queryRaw: Tx['$queryRaw'] }, seal: AuditSeal): Promise<boolean> {
  const [row] = await db.$queryRaw<{ stored: boolean }[]>`
    SELECT prudent_record_audit_seal(${seal.tenantId}::uuid, ${seal.seq}, ${seal.hash}, ${seal.sealedAt},
                                     ${seal.keyId}, ${seal.signature}) AS stored`;
  return row?.stored === true;
}
