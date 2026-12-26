import { generateKeyPairSync } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { type AuditSeal, auditSealKeyId, verifyAuditSeals } from '@ark-prudent/database';
import { sealAuditHeads } from './audit-sealer';

const T = '018f4be0-0000-7000-8000-000000000001';
const head = (seq: number, tenantId = T) => ({
  tenantId,
  seq: BigInt(seq),
  hash: `sha256:${String(seq).padStart(64, '0')}`,
});
const key = () => generateKeyPairSync('ed25519');

describe('sealAuditHeads', () => {
  it('signs each head it is given and stores it, with seals a verifier accepts', async () => {
    const k = key();
    const sealed: AuditSeal[] = [];
    const n = await sealAuditHeads({
      heads: () => Promise.resolve([head(3)]),
      store: () => Promise.resolve(true),
      key: k.privateKey,
      batch: 10,
      onSealed: (s) => sealed.push(s),
    });
    expect(n).toBe(1);
    const record = {
      ...head(3),
      id: 'x',
      eventType: 'e',
      payload: {},
      recordedAt: new Date(),
      prevHash: 'p',
    };
    const records = [{ ...record, seq: 1n }, { ...record, seq: 2n }, record];
    expect(
      verifyAuditSeals(records, sealed, new Map([[auditSealKeyId(k.publicKey), k.publicKey]])),
    ).toMatchObject({ ok: true, sealedThrough: 3n });
  });

  it('keeps going while batches come back full, stops on a short one or the cap, and skips seals already stored', async () => {
    const k = key();
    const heads = vi
      .fn()
      .mockResolvedValueOnce([head(1), head(2)])
      .mockResolvedValueOnce([head(3)])
      .mockResolvedValue([head(9), head(10)]);
    const seen: bigint[] = [];
    const store = vi.fn((s: AuditSeal) => Promise.resolve(s.seq !== 2n));
    await sealAuditHeads({ heads, store, key: k.privateKey, batch: 2, onSealed: (s) => seen.push(s.seq) });
    expect(heads).toHaveBeenCalledTimes(2);
    expect(seen).toEqual([1n, 3n]);
    heads.mockClear();
    await sealAuditHeads({ heads, store, key: k.privateKey, batch: 2, maxBatches: 3 });
    expect(heads).toHaveBeenCalledTimes(3);
  });

  it('seals the other tenants when one head is refused, and reports the refused one', async () => {
    const k = key();
    const bad = '018f4be0-0000-7000-8000-0000000000ba';
    const seen: string[] = [];
    const errors: string[] = [];
    const n = await sealAuditHeads({
      heads: () => Promise.resolve([head(5, bad), head(1), head(2, '018f4be0-0000-7000-8000-000000000002')]),
      store: (s) =>
        s.tenantId === bad ? Promise.reject(new Error('no audit record 5')) : Promise.resolve(true),
      key: k.privateKey,
      batch: 10,
      onSealed: (s) => seen.push(s.tenantId),
      onError: (h) => errors.push(h.tenantId),
    });
    expect(n).toBe(2);
    expect(seen).toHaveLength(2);
    expect(errors).toEqual([bad]);
  });

  it('reports each seal as it is stored, so a run that then fails still leaves the outside copy', async () => {
    const k = key();
    const seen: bigint[] = [];
    const heads = vi
      .fn()
      .mockResolvedValueOnce([head(1), head(2)])
      .mockRejectedValueOnce(new Error('connection lost'));
    await expect(
      sealAuditHeads({
        heads,
        store: () => Promise.resolve(true),
        key: k.privateKey,
        batch: 2,
        onSealed: (s) => seen.push(s.seq),
      }),
    ).rejects.toThrow('connection lost');
    expect(seen).toEqual([1n, 2n]);
  });

  it('ends the run when a full batch stores nothing, rather than asking for the same heads again', async () => {
    const heads = vi.fn().mockResolvedValue([head(1), head(2)]);
    await sealAuditHeads({
      heads,
      store: () => Promise.reject(new Error('refused')),
      key: key().privateKey,
      batch: 2,
      maxBatches: 20,
    });
    expect(heads).toHaveBeenCalledTimes(1);
  });
});
