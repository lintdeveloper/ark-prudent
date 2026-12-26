import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  AUDIT_EXPORTED_EVENT,
  type AuditExportFile,
  type AuditRecord,
  appendAuditEvent,
  auditHeadsToSeal,
  buildAuditExport,
  computeAuditHash,
  developmentAuditSealKey,
  organizationScope,
  parseAuditExport,
  parseAuditSealPrivateKey,
  parseAuditSealPublicKeys,
  readAuditTrail,
  recordAuditSeal,
  sampleOrgId,
  seedSampleData,
  signAuditSeal,
  tenantScope,
  verifyAuditExport,
  withOrganizationTx,
  withTenantTx,
} from '@ark-prudent/database';
import { app, newTenant, owner, worker } from './clients';

/**
 * The audit export (ADR-042) against PostgreSQL as the real roles: built as the API builds it (the
 * export's own record appended first, in the same transaction), then verified OFFLINE by the same
 * function the auditor's command runs. Includes the owner's rewrite that ADR-039's seals exist for.
 */
const ownerDb = owner();
const appDb = app(3);
const workerDb = worker();
const dev = developmentAuditSealKey();
const privateKey = parseAuditSealPrivateKey(dev.privateKey);
const publicKeys = parseAuditSealPublicKeys(dev.publicKey);
const EXPORTER = randomUUID();
let t: string;

const append = (tenant: string, n: number) =>
  withTenantTx(appDb, tenantScope(tenant), (tx) =>
    appendAuditEvent(tx, tenantScope(tenant), {
      id: randomUUID(),
      eventType: 'repayment.recorded',
      payload: { n, amount: String(n * 1000) },
    }),
  );

/** As the handler does it, in Prudent's organization scope; `hold` runs after the export record is appended. */
const exportAs = (tenant: string, hold?: () => Promise<void>) =>
  withOrganizationTx(
    appDb,
    organizationScope(tenantScope(tenant), sampleOrgId(tenant, 'prudent')),
    async (tx) => {
      const scope = tenantScope(tenant);
      const own = await appendAuditEvent(tx, scope, {
        id: randomUUID(),
        eventType: AUDIT_EXPORTED_EVENT,
        payload: { byUserId: EXPORTER, format: 'ark-prudent/audit-export', version: 1 },
      });
      await hold?.();
      return buildAuditExport(tx, scope, { own, exportedBy: { userId: EXPORTER }, publicKeys, pageSize: 3 });
    },
  );

/** The trail as Prudent reads it (the audit read policy is organization-scoped, ADR-032). */
const trailOf = (tenant: string) =>
  withOrganizationTx(appDb, organizationScope(tenantScope(tenant), sampleOrgId(tenant, 'prudent')), (tx) =>
    readAuditTrail(tx, tenantScope(tenant)),
  );
const offline = (file: AuditExportFile, keys = publicKeys) =>
  verifyAuditExport(parseAuditExport(file.body), keys);

/** Seal every head the worker would, until `tenant`'s is sealed (the shared database holds many). */
async function sealAll(): Promise<void> {
  for (;;) {
    const heads = await auditHeadsToSeal(workerDb, 1000);
    for (const head of heads)
      await recordAuditSeal(workerDb, signAuditSeal({ ...head, sealedAt: new Date() }, privateKey));
    if (heads.length < 1000) return;
  }
}

beforeAll(async () => {
  t = await newTenant(ownerDb, 'audit-export');
  await seedSampleData(ownerDb, t, 'unused');
  for (let n = 1; n <= 7; n++) await append(t, n);
  await sealAll();
  await append(t, 8); // an unsealed tail
});
afterAll(async () => {
  await Promise.all([ownerDb.$disconnect(), appDb.$disconnect(), workerDb.$disconnect()]);
});

describe('the audit export', () => {
  it('holds the whole trail, paged, and verifies offline, sealed up to the tail', async () => {
    const file = await exportAs(t);
    const v = offline(file);
    expect(v).toMatchObject({ ok: true, tenantId: t, exportedBy: EXPORTER, sealsChecked: true });
    if (!v.ok) throw new Error('unreachable');
    expect(v.length).toBe(file.records);
    expect(v.length).toBeGreaterThanOrEqual(9);
    // Sealed through the 7th append; the 8th and the export itself are not sealed yet.
    expect(v.unsealed).toBe(2);
    expect(file.fileName).toBe(`audit-export-${t}-${new Date().toISOString().slice(0, 10)}.jsonl`);
  });

  it('is itself in the trail, after commit, as the last record of the file', async () => {
    const file = await exportAs(t);
    const records = await trailOf(t);
    const last = records.at(-1)!;
    expect(last).toMatchObject({ eventType: AUDIT_EXPORTED_EVENT, payload: { byUserId: EXPORTER } });
    expect(Number(last.seq)).toBe(file.records);
  });

  it('is a consistent cut: a write made during the export waits for it and is not in the file', async () => {
    let releaseExport!: () => void;
    const held = new Promise<void>((r) => (releaseExport = r));
    let appended: AuditRecord | undefined;
    let exportedFirst = false;
    const exporting = exportAs(t, async () => {
      // The export record holds the chain head: start a write now and let it queue behind us.
      const writing = append(t, 99).then((r) => {
        appended = r;
        return r;
      });
      await new Promise((r) => setTimeout(r, 300));
      exportedFirst = appended === undefined;
      releaseExport();
      void writing;
    });
    await held;
    const file = await exporting;
    await new Promise((r) => setTimeout(r, 50));
    expect(exportedFirst).toBe(true);
    const end = JSON.parse(file.body.trimEnd().split('\n').at(-1)!) as { head: { seq: string } };
    for (let i = 0; i < 50 && !appended; i++) await new Promise((r) => setTimeout(r, 20));
    expect(appended!.seq).toBe(BigInt(end.head.seq) + 1n);
    expect(file.body).not.toContain('"n":99');
    expect(offline(file)).toMatchObject({ ok: true });
  });

  it('shows the owner’s rewrite of a sealed record, though the chain in the file is consistent', async () => {
    const u = await newTenant(ownerDb, 'audit-export-forged');
    await seedSampleData(ownerDb, u, 'unused');
    for (let n = 1; n <= 4; n++) await append(u, n);
    await sealAll();
    const records = await trailOf(u);
    const target = records.find((r) => r.eventType === 'repayment.recorded' && r.payload.n === 2)!;
    let prev = records[Number(target.seq) - 2]?.hash;
    await ownerDb.$transaction(async (tx) => {
      await tx.$executeRawUnsafe('SET LOCAL session_replication_role = replica');
      for (const r of records.filter((x) => x.seq >= target.seq)) {
        const payload = r.seq === target.seq ? { ...r.payload, amount: '999999999' } : r.payload;
        const next = { ...r, payload, prevHash: prev ?? r.prevHash };
        const hash = computeAuditHash(next);
        await tx.$executeRaw`UPDATE audit_events SET payload = ${JSON.stringify(payload)}::jsonb,
            prev_hash = ${next.prevHash}, hash = ${hash} WHERE tenant_id = ${u}::uuid AND seq = ${r.seq}`;
        prev = hash;
      }
      await tx.$executeRaw`UPDATE audit_chain_heads SET last_hash = ${prev} WHERE tenant_id = ${u}::uuid`;
    });

    const file = await exportAs(u);
    const sealedAt = records.at(-1)!.seq; // the one seal, over the last append
    expect(offline(file)).toMatchObject({
      ok: false,
      seq: sealedAt,
      reason: 'the record differs from what was sealed',
    });
    // Without the auditor's key, the forged file's chain alone would have looked intact.
    expect(offline(file, new Map())).toMatchObject({ ok: true, sealsChecked: false });
  });
});
