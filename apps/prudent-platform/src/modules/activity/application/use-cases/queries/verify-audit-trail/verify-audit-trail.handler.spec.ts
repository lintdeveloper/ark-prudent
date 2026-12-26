import { describe, expect, it, vi } from 'vitest';
import {
  AUDIT_GENESIS_HASH,
  type AuditRecord,
  type AuditSeal,
  computeAuditHash,
  developmentAuditSealKey,
  parseAuditSealPrivateKey,
  signAuditSeal,
} from '@ark-prudent/database';
import { VerifyAuditTrailHandler } from './verify-audit-trail.handler';
import { VerifyAuditTrailQuery } from './verify-audit-trail.query';

const world = vi.hoisted(() => ({
  records: [] as unknown[],
  seals: [] as unknown[],
  /** Runs once, after the FIRST read: an entry appended and sealed between the handler's reads. */
  between: undefined as undefined | (() => void),
}));
vi.mock('@ark-prudent/database', async (importOriginal) => {
  const real = await importOriginal<Record<string, unknown>>();
  const afterRead = <T>(value: T): T => {
    const step = world.between;
    world.between = undefined;
    step?.();
    return value;
  };
  return {
    ...real,
    readAuditTrail: () => Promise.resolve(afterRead([...world.records])),
    readAuditSeals: () => Promise.resolve(afterRead([...world.seals])),
  };
});

const T = '018f4be0-0000-7000-8000-000000000001';
const dev = developmentAuditSealKey();
const key = parseAuditSealPrivateKey(dev.privateKey);
const append = () => {
  const records = world.records as AuditRecord[];
  const seq = BigInt(records.length + 1);
  const r = {
    tenantId: T,
    seq,
    id: `018f4be0-0000-7000-8000-${String(seq).padStart(12, '0')}`,
    eventType: 'repayment.recorded',
    payload: { n: Number(seq) },
    recordedAt: new Date(Date.UTC(2026, 11, 26, 9, 0, Number(seq))),
    prevHash: records.at(-1)?.hash ?? AUDIT_GENESIS_HASH,
  };
  const record = { ...r, hash: computeAuditHash(r) };
  records.push(record);
  return record;
};
const seal = (r: AuditRecord) =>
  (world.seals as AuditSeal[]).push(
    signAuditSeal({ tenantId: T, seq: r.seq, hash: r.hash, sealedAt: new Date() }, key),
  );

const handler = () =>
  new VerifyAuditTrailHandler(
    {
      asMember: (_actor: unknown, fn: (tx: unknown, ctx: unknown) => unknown) =>
        fn(
          {},
          {
            member: { role: 'prudent_admin', organization: { type: 'prudent' } },
            scope: { tenantId: T },
          },
        ),
    } as never,
    { AUDIT_SEAL_PUBLIC_KEYS: dev.publicKey } as never,
  );

describe('VerifyAuditTrailHandler', () => {
  it('does not report tampering when an entry is appended and sealed between its two reads', async () => {
    world.records = [];
    world.seals = [];
    for (let i = 0; i < 3; i++) seal(append());
    world.between = () => seal(append());
    await expect(handler().execute(new VerifyAuditTrailQuery({} as never))).resolves.toMatchObject({
      intact: true,
    });
  });

  it('still reports a sealed entry that is gone', async () => {
    world.records = [];
    world.seals = [];
    for (let i = 0; i < 3; i++) seal(append());
    (world.records as AuditRecord[]).pop();
    await expect(handler().execute(new VerifyAuditTrailQuery({} as never))).resolves.toEqual({
      intact: false,
      brokenAt: '3',
      reason: 'a sealed record is missing',
    });
  });
});
