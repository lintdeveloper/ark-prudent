import { createPublicKey, generateKeyPairSync } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { AUDIT_GENESIS_HASH, type AuditRecord, computeAuditHash, verifyAuditTrail } from './audit-trail';
import {
  auditSealKeyId,
  developmentAuditSealKey,
  parseAuditSealPrivateKey,
  parseAuditSealPublicKeys,
  signAuditSeal,
  verifyAuditSeals,
} from './audit-seal';

const T = '018f4be0-0000-7000-8000-000000000001';
const keys = () => generateKeyPairSync('ed25519');
const b64 = (k: { export(o: object): Buffer | string }, type: 'pkcs8' | 'spki') =>
  (k.export({ type, format: 'der' }) as Buffer).toString('base64');

function chain(n: number, payloadOf = (i: number) => ({ n: i })): AuditRecord[] {
  const out: AuditRecord[] = [];
  let prev = AUDIT_GENESIS_HASH;
  for (let i = 1; i <= n; i++) {
    const r = {
      tenantId: T,
      seq: BigInt(i),
      id: `018f4be0-0000-7000-8000-${String(i).padStart(12, '0')}`,
      eventType: 'transaction.created',
      payload: payloadOf(i),
      recordedAt: new Date(Date.UTC(2026, 11, 26, 10, 0, i)),
      prevHash: prev,
    };
    const hash = computeAuditHash(r);
    out.push({ ...r, hash });
    prev = hash;
  }
  return out;
}

const sealAt = (records: AuditRecord[], seq: number, key: ReturnType<typeof keys>['privateKey']) =>
  signAuditSeal({ tenantId: T, seq: BigInt(seq), hash: records[seq - 1]!.hash, sealedAt: new Date() }, key);

describe('audit seals', () => {
  it('verifies seals over an untouched chain, and reports how far it is sealed', () => {
    const k = keys();
    const records = chain(5);
    const seals = [sealAt(records, 2, k.privateKey), sealAt(records, 4, k.privateKey)];
    const pub = new Map([[auditSealKeyId(k.publicKey), k.publicKey]]);
    expect(verifyAuditSeals(records, seals, pub)).toMatchObject({ ok: true, seals: 2, sealedThrough: 4n });
    expect(verifyAuditSeals(records, [], pub)).toEqual({
      ok: true,
      seals: 0,
      sealedThrough: null,
      sealedAt: null,
    });
  });

  it('catches the rewrite the chain alone cannot: one record edited and every later hash recomputed', () => {
    const k = keys();
    const original = chain(5);
    const seals = [sealAt(original, 3, k.privateKey)];
    // The forger edits record 2 and rebuilds the chain from there: it verifies perfectly.
    const forged = chain(5, (i) => (i === 2 ? { n: 2, amount: 'changed' } : { n: i }));
    expect(verifyAuditTrail(forged)).toEqual({ ok: true, length: 5 });
    const pub = new Map([[auditSealKeyId(k.publicKey), k.publicKey]]);
    expect(verifyAuditSeals(forged, seals, pub)).toEqual({
      ok: false,
      seq: 3n,
      reason: 'the record differs from what was sealed',
    });
  });

  it('refuses a forged or altered seal, one by an unknown key, and a sealed record that is gone', () => {
    const k = keys();
    const other = keys();
    const records = chain(3);
    const pub = new Map([[auditSealKeyId(k.publicKey), k.publicKey]]);
    const good = sealAt(records, 3, k.privateKey);
    // Re-pointed at a forged head but keeping the signature: the signature no longer covers it.
    const repointed = { ...good, hash: `sha256:${'f'.repeat(64)}` };
    expect(verifyAuditSeals(records, [repointed], pub)).toMatchObject({
      ok: false,
      reason: 'the seal signature does not verify',
    });
    // Signed by a key the verifier does not trust.
    expect(verifyAuditSeals(records, [sealAt(records, 3, other.privateKey)], pub)).toMatchObject({
      ok: false,
      reason: expect.stringContaining('not configured') as string,
    });
    // A truncated chain: the sealed record no longer exists.
    expect(verifyAuditSeals(records.slice(0, 2), [good], pub)).toMatchObject({
      ok: false,
      reason: 'a sealed record is missing',
    });
    // A signature that is not even base64url bytes of the right length.
    expect(verifyAuditSeals(records, [{ ...good, signature: 'x' }], pub)).toMatchObject({ ok: false });
  });

  it('derives the same development key every time, and it is a working Ed25519 pair', () => {
    const a = developmentAuditSealKey();
    expect(developmentAuditSealKey()).toEqual(a);
    const priv = parseAuditSealPrivateKey(a.privateKey);
    const pub = parseAuditSealPublicKeys(a.publicKey);
    expect([...pub.keys()]).toEqual([a.keyId]);
    const records = chain(2);
    expect(verifyAuditSeals(records, [sealAt(records, 2, priv)], pub)).toMatchObject({ ok: true });
  });

  it('reads keys in their configured form, and derives the id from the key', () => {
    const k = keys();
    const priv = parseAuditSealPrivateKey(b64(k.privateKey, 'pkcs8'));
    const pubs = parseAuditSealPublicKeys(` ${b64(k.publicKey, 'spki')} , ${b64(keys().publicKey, 'spki')}`);
    expect(pubs.size).toBe(2);
    expect(pubs.has(auditSealKeyId(createPublicKey(priv)))).toBe(true);
    expect(auditSealKeyId(k.publicKey)).toMatch(/^ed25519:[0-9a-f]{16}$/);
    const rsa = generateKeyPairSync('rsa', { modulusLength: 1024 });
    expect(() => parseAuditSealPrivateKey(b64(rsa.privateKey, 'pkcs8'))).toThrow('not an Ed25519 key');
  });
});
