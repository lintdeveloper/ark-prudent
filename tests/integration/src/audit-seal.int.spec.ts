import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  type AuditRecord,
  appendAuditEvent,
  auditHeadsToSeal,
  developmentAuditSealKey,
  parseAuditSealPrivateKey,
  parseAuditSealPublicKeys,
  computeAuditHash,
  organizationScope,
  readAuditSeals,
  readAuditTrail,
  recordAuditSeal,
  sampleOrgId,
  seedSampleData,
  signAuditSeal,
  tenantScope,
  verifyAuditSeals,
  verifyAuditTrail,
  withOrganizationTx,
  withTenantTx,
} from '@ark-prudent/database';
import { app, newTenant, owner, worker } from './clients';

/**
 * Seals over the audit chain (ARK-40, ADR-039), against PostgreSQL as the real roles. The point of
 * a seal is the attacker the chain cannot catch: one who writes the tables as their owner, edits a
 * record and recomputes every later hash and the head. That rewrite is performed here, and the
 * chain is shown to verify while the seals do not.
 */
const ownerDb = owner();
const appDb = app(2);
const workerDb = worker();
// The development key, never a throwaway one: audit_seals is append-only and this database is
// shared, so a seal made here must stay one the local API can check.
const dev = developmentAuditSealKey();
const key = { privateKey: parseAuditSealPrivateKey(dev.privateKey) };
const publicKeys = parseAuditSealPublicKeys(dev.publicKey);
let t: string;

const append = (tenant: string, n: number) =>
  withTenantTx(appDb, tenantScope(tenant), (tx) =>
    appendAuditEvent(tx, tenantScope(tenant), {
      id: randomUUID(),
      eventType: 'repayment.recorded',
      payload: { n, amount: String(n * 1000) },
    }),
  );
const asPrudent = <T>(tenant: string, fn: Parameters<typeof withOrganizationTx<T>>[2]) =>
  withOrganizationTx(appDb, organizationScope(tenantScope(tenant), sampleOrgId(tenant, 'prudent')), fn);
const trailOf = (tenant: string) =>
  asPrudent(tenant, async (tx) => ({
    records: await readAuditTrail(tx, tenantScope(tenant)),
    seals: await readAuditSeals(tx, tenantScope(tenant)),
  }));
/**
 * Seal as the worker does: every head ahead of its last seal, oldest first, batch after batch. The
 * shared test database holds thousands of tenants, so `tenant` is rarely in the first batch.
 * Returns whether a seal was stored for `tenant`.
 */
async function sealAs(tenant: string): Promise<boolean> {
  let sealed = false;
  for (;;) {
    const heads = await auditHeadsToSeal(workerDb, 1000);
    for (const head of heads) {
      const stored = await recordAuditSeal(
        workerDb,
        signAuditSeal({ ...head, sealedAt: new Date() }, key.privateKey),
      );
      if (head.tenantId === tenant) sealed ||= stored;
    }
    if (heads.length < 1000) return sealed;
  }
}

beforeAll(async () => {
  t = await newTenant(ownerDb, 'audit-seal');
  await seedSampleData(ownerDb, t, 'unused');
  for (let n = 1; n <= 3; n++) await append(t, n);
});
afterAll(async () => {
  await Promise.all([ownerDb.$disconnect(), appDb.$disconnect(), workerDb.$disconnect()]);
});

describe('audit seals', () => {
  it('are made by the worker through its two functions, once per head', async () => {
    expect(await sealAs(t)).toBe(true);
    expect(await sealAs(t)).toBe(false); // nothing newer to seal
    await append(t, 4);
    expect(await sealAs(t)).toBe(true);
    const { records, seals } = await trailOf(t);
    expect(seals.map((s) => s.seq)).toEqual([3n, 4n]);
    expect(verifyAuditSeals(records, seals, publicKeys)).toMatchObject({ ok: true, sealedThrough: 4n });
  });

  it('catch a rewrite by the table owner that leaves the chain itself verifying', async () => {
    await append(t, 5); // unsealed tail
    // The forger: triggers off for their session, record 2 edited, every later hash and the head
    // recomputed, exactly as a careful attacker with the owner's credentials would.
    const { records } = await trailOf(t);
    const forged: AuditRecord[] = [];
    let prev = records[0]!.hash;
    forged.push(records[0]!);
    for (const r of records.slice(1)) {
      const payload = r.seq === 2n ? { ...r.payload, amount: '999999999' } : r.payload;
      const next = { ...r, payload, prevHash: prev };
      const hash = computeAuditHash(next);
      forged.push({ ...next, hash });
      prev = hash;
    }
    await ownerDb.$transaction(async (tx) => {
      await tx.$executeRawUnsafe(`SET LOCAL session_replication_role = replica`);
      for (const r of forged.slice(1))
        await tx.$executeRaw`
          UPDATE audit_events SET payload = ${JSON.stringify(r.payload)}::jsonb, prev_hash = ${r.prevHash}, hash = ${r.hash}
           WHERE tenant_id = ${t}::uuid AND seq = ${r.seq}`;
      await tx.$executeRaw`UPDATE audit_chain_heads SET last_hash = ${prev} WHERE tenant_id = ${t}::uuid`;
    });

    const after = await trailOf(t);
    expect(after.records[1]!.payload).toMatchObject({ amount: '999999999' });
    // The chain alone cannot tell.
    expect(verifyAuditTrail(after.records)).toEqual({ ok: true, length: 5 });
    // The first seal over the rewritten span can.
    expect(verifyAuditSeals(after.records, after.seals, publicKeys)).toEqual({
      ok: false,
      seq: 3n,
      reason: 'the record differs from what was sealed',
    });
  });

  it('are refused when they do not match the stored record, and never written or changed directly', async () => {
    const u = await newTenant(ownerDb, 'audit-seal-guard');
    await seedSampleData(ownerDb, u, 'unused');
    await append(u, 1);
    const head = { tenantId: u, seq: 1n, hash: (await trailOf(u)).records[0]!.hash };
    const wrong = signAuditSeal(
      { ...head, hash: `sha256:${'0'.repeat(64)}`, sealedAt: new Date() },
      key.privateKey,
    );
    await expect(recordAuditSeal(workerDb, wrong)).rejects.toThrow(/no audit record 1 with that hash/);
    const ahead = signAuditSeal({ ...head, seq: 2n, sealedAt: new Date() }, key.privateKey);
    await expect(recordAuditSeal(workerDb, ahead)).rejects.toThrow(/no audit record 2/);

    // Neither runtime role writes the table; the worker cannot even read it.
    await expect(
      withTenantTx(
        appDb,
        tenantScope(u),
        (tx) => tx.$executeRaw`INSERT INTO audit_seals VALUES (${u}::uuid, 1, ${head.hash}, now(), 'k', 's')`,
      ),
    ).rejects.toThrow(/permission denied/);
    await expect(workerDb.$queryRaw`SELECT 1 FROM audit_seals`).rejects.toThrow(/permission denied/);

    // Append-only, even for the owner.
    expect(await sealAs(u)).toBe(true);
    for (const sql of [
      `UPDATE audit_seals SET signature = 'x' WHERE tenant_id = '${u}'`,
      `DELETE FROM audit_seals WHERE tenant_id = '${u}'`,
      `TRUNCATE audit_seals`,
    ])
      await expect(ownerDb.$executeRawUnsafe(sql), sql).rejects.toThrow(/append-only/);
  });

  it('are read by Prudent in its own tenant only, never by a party', async () => {
    const own = await trailOf(t);
    expect(own.seals.every((s) => s.tenantId === t)).toBe(true);
    const asInvestor = await withOrganizationTx(
      appDb,
      organizationScope(tenantScope(t), sampleOrgId(t, 'investor-a')),
      (tx) => tx.$queryRaw<{ n: bigint }[]>`SELECT count(*) AS n FROM audit_seals`,
    );
    expect(Number(asInvestor[0]!.n)).toBe(0);
  });
});
