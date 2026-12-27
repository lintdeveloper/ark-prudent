import { describe, expect, it, vi } from 'vitest';
import {
  AUDIT_GENESIS_HASH,
  type AuditRecord,
  computeAuditHash,
  developmentAuditSealKey,
  parseAuditExport,
  parseAuditSealPublicKeys,
  verifyAuditExport,
} from '@ark-prudent/database';
import { ExportAuditTrailHandler } from './export-audit-trail.handler';
import { ExportAuditTrailCommand } from './export-audit-trail.command';

const world = { records: [] as AuditRecord[], log: [] as string[] };
/** Transaction `n`: no seals, and the trail's pages as Postgres rows; every read is logged. */
const txNo = (n: number) => ({
  n,
  $queryRaw: (strings: TemplateStringsArray, ...values: unknown[]) => {
    world.log.push(`read ${n}`);
    if (strings.join('?').includes('FROM audit_seals')) return Promise.resolve([]);
    const [, after, through, limit] = values as [string, bigint, bigint, number];
    return Promise.resolve(
      world.records
        .filter((r) => r.seq > after && r.seq <= through)
        .slice(0, limit)
        .map((r) => ({
          tenant_id: r.tenantId,
          seq: r.seq,
          id: r.id,
          event_type: r.eventType,
          payload: r.payload,
          prev_hash: r.prevHash,
          hash: r.hash,
          recorded_at: r.recordedAt,
        })),
    );
  },
});

const T = '018f4be0-0000-7000-8000-000000000001';
const USER = '018f4be0-0000-7000-8000-0000000000aa';
const dev = developmentAuditSealKey();

function append(eventType: string, payload: Record<string, unknown>): AuditRecord {
  const records = world.records;
  const r = {
    tenantId: T,
    seq: BigInt(records.length + 1),
    id: `018f4be0-0000-7000-8000-${String(records.length + 1).padStart(12, '0')}`,
    eventType,
    payload,
    recordedAt: new Date(Date.UTC(2026, 11, 26, 9, 0, records.length)),
    prevHash: records.at(-1)?.hash ?? AUDIT_GENESIS_HASH,
  };
  const record = { ...r, hash: computeAuditHash(r) };
  records.push(record);
  return record;
}

const handler = (member: { role: string; organization: { type: string } }) => {
  const record = vi.fn(
    (tx: { n: number }, _scope: unknown, type: string, payload: Record<string, unknown>) => {
      world.log.push(`record ${tx.n}`);
      return Promise.resolve(append(type, payload));
    },
  );
  let calls = 0;
  const h = new ExportAuditTrailHandler(
    {
      asMember: async (_actor: unknown, fn: (tx: unknown, ctx: unknown) => Promise<unknown>) => {
        const n = ++calls;
        world.log.push(`begin ${n}`);
        const out = await fn(txNo(n), { member: { ...member, userId: USER }, scope: { tenantId: T } });
        world.log.push(`commit ${n}`);
        return out;
      },
    } as never,
    { record } as never,
    { AUDIT_SEAL_PUBLIC_KEYS: dev.publicKey } as never,
  );
  return { h, record };
};

describe('ExportAuditTrailHandler', () => {
  it('records the export, by whom, and ends the file with that record', async () => {
    world.records = [];
    world.log = [];
    append('transaction.created', { byUserId: USER });
    const { h, record } = handler({ role: 'prudent_admin', organization: { type: 'prudent' } });
    const file = await h.execute(new ExportAuditTrailCommand({} as never));
    expect(record).toHaveBeenCalledTimes(1);
    expect(record.mock.calls[0]![2]).toBe('audit.exported');
    expect(record.mock.calls[0]![3]).toMatchObject({ byUserId: USER });
    const v = verifyAuditExport(parseAuditExport(file.body), parseAuditSealPublicKeys(dev.publicKey));
    expect(v).toMatchObject({ ok: true, length: 2, exportedBy: USER });
  });

  it('commits its own record before reading anything, and reads in short transactions of their own (F4)', async () => {
    world.records = [];
    world.log = [];
    for (let i = 0; i < 5; i++) append('repayment.recorded', { n: i });
    const { h } = handler({ role: 'prudent_admin', organization: { type: 'prudent' } });
    await h.execute(new ExportAuditTrailCommand({} as never));
    // The head lock is taken by the append and released at its commit: nothing is read under it.
    expect(world.log.slice(0, 3)).toEqual(['begin 1', 'record 1', 'commit 1']);
    expect(world.log.filter((e) => e.startsWith('read 1'))).toEqual([]);
    expect(world.log.filter((e) => e.startsWith('read')).length).toBeGreaterThan(1);
  });

  it('refuses anyone but a Prudent administrator, before writing anything', async () => {
    for (const member of [
      { role: 'prudent_analyst', organization: { type: 'prudent' } },
      { role: 'prudent_verifier', organization: { type: 'prudent' } },
      { role: 'prudent_admin', organization: { type: 'investor' } },
    ]) {
      world.records = [];
      world.log = [];
      const { h, record } = handler(member);
      await expect(h.execute(new ExportAuditTrailCommand({} as never))).rejects.toMatchObject({
        code: 'forbidden',
      });
      expect(record).not.toHaveBeenCalled();
    }
  });
});
