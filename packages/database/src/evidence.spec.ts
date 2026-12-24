import { describe, expect, it } from 'vitest';
import {
  EVIDENCE_GENESIS_HASH,
  type EvidenceRecord,
  computeEvidenceHash,
  verifyEvidenceChain,
} from './evidence';

const T = '0193f1a2-0000-7000-8000-000000000001';

function chain(n: number): EvidenceRecord[] {
  const out: EvidenceRecord[] = [];
  let prev = EVIDENCE_GENESIS_HASH;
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
    const hash = computeEvidenceHash(r);
    out.push({ ...r, hash });
    prev = hash;
  }
  return out;
}

describe('verifyEvidenceChain', () => {
  it('accepts an intact chain', () => {
    expect(verifyEvidenceChain(chain(3))).toEqual({ ok: true, length: 3 });
  });

  it('detects an edited payload', () => {
    const c = chain(3);
    c[1] = { ...c[1]!, payload: { status: 'draft', n: 2 } };
    expect(verifyEvidenceChain(c)).toMatchObject({
      ok: false,
      seq: 2n,
      reason: 'hash does not match content',
    });
  });

  it('detects a deleted record', () => {
    const c = chain(3);
    c.splice(1, 1);
    expect(verifyEvidenceChain(c)).toMatchObject({ ok: false, seq: 3n });
  });

  it('detects a re-hashed record that no longer links to its successor', () => {
    const c = chain(3);
    const forged = { ...c[1]!, payload: { status: 'draft', n: 2 } };
    c[1] = { ...forged, hash: computeEvidenceHash(forged) };
    expect(verifyEvidenceChain(c)).toMatchObject({ ok: false, seq: 3n, reason: 'prev_hash does not link' });
  });
});
