import { describe, expect, it } from 'vitest';
import { AUDIT_GENESIS_HASH, type AuditRecord, computeAuditHash, verifyAuditTrail } from './audit-trail';

const T = '0193f1a2-0000-7000-8000-000000000001';

function chain(n: number): AuditRecord[] {
  const out: AuditRecord[] = [];
  let prev = AUDIT_GENESIS_HASH;
  for (let i = 1; i <= n; i++) {
    const r = {
      tenantId: T,
      seq: BigInt(i),
      id: `0193f1a2-0000-7000-8000-00000000010${i}`,
      eventType: 'monitoring_report.published',
      payload: { status: 'published', n: i },
      recordedAt: new Date(Date.UTC(2026, 11, 24, 10, 0, i)),
      prevHash: prev,
    };
    const hash = computeAuditHash(r);
    out.push({ ...r, hash });
    prev = hash;
  }
  return out;
}

describe('verifyAuditTrail', () => {
  it('accepts an intact chain', () => {
    expect(verifyAuditTrail(chain(3))).toEqual({ ok: true, length: 3 });
  });

  it('detects an edited payload', () => {
    const c = chain(3);
    c[1] = { ...c[1]!, payload: { status: 'draft', n: 2 } };
    expect(verifyAuditTrail(c)).toMatchObject({
      ok: false,
      seq: 2n,
      reason: 'hash does not match content',
    });
  });

  it('detects a deleted record', () => {
    const c = chain(3);
    c.splice(1, 1);
    expect(verifyAuditTrail(c)).toMatchObject({ ok: false, seq: 3n });
  });

  it('detects a re-hashed record that no longer links to its successor', () => {
    const c = chain(3);
    const forged = { ...c[1]!, payload: { status: 'draft', n: 2 } };
    c[1] = { ...forged, hash: computeAuditHash(forged) };
    expect(verifyAuditTrail(c)).toMatchObject({ ok: false, seq: 3n, reason: 'prev_hash does not link' });
  });
});
