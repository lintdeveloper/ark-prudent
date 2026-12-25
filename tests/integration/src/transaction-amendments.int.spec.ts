import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  Prisma,
  type Tx,
  organizationScope,
  sampleOrgId,
  sampleTransactionId,
  sampleUserId,
  seedSampleData,
  tenantScope,
  withOrganizationTx,
} from '@ark-prudent/database';
import { app, newTenant, owner } from './clients';

/**
 * Transaction corrections and amendments (ADR-031) as the runtime role: a term changes only with its
 * recorded correction or amendment, in order, against the evidence already held, and both parties
 * read the history.
 */
const ownerDb = owner();
const appDb = app(4);
let t1: string;
let t2: string;

beforeAll(async () => {
  t1 = await newTenant(ownerDb, 'amend-1');
  t2 = await newTenant(ownerDb, 'amend-2');
  await seedSampleData(ownerDb, t1, 'unused');
  await seedSampleData(ownerDb, t2, 'unused');
});
afterAll(async () => {
  await Promise.all([ownerDb.$disconnect(), appDb.$disconnect()]);
});

type OrgKey = Parameters<typeof sampleOrgId>[1];
const as = <T>(tenant: string, org: OrgKey, fn: Parameters<typeof withOrganizationTx<T>>[2]) =>
  withOrganizationTx(appDb, organizationScope(tenantScope(tenant), sampleOrgId(tenant, org)), fn);
const ALPHA = 'TX-ALPHA-SESAME';
const HORIZON = 'TX-HORIZON-SOYBEANS';

type Basis =
  | { kind: 'correction'; reason: string }
  | { kind: 'amendment'; reference: string; effectiveDate: string; reason?: string };
type Changes = Record<string, { from: string; to: string }>;
async function record(
  tx: Tx,
  tenant: string,
  transaction: string,
  basis: Basis,
  sequence?: number,
  changes: Changes = { field: { from: 'a', to: 'b' } },
) {
  const txId = sampleTransactionId(tenant, transaction);
  const [next] = await tx.$queryRaw<{ n: number }[]>`
    SELECT (COALESCE(MAX(sequence), 0) + 1)::int AS n FROM transaction_amendments WHERE transaction_id = ${txId}::uuid`;
  const ref = basis.kind === 'amendment' ? basis.reference : null;
  const eff = basis.kind === 'amendment' ? basis.effectiveDate : null;
  await tx.$executeRaw`
    INSERT INTO transaction_amendments (id, tenant_id, transaction_id, sequence, kind, reason, amendment_reference,
      effective_date, changes, made_by_user_id)
    VALUES (${randomUUID()}::uuid, ${tenant}::uuid, ${txId}::uuid, ${sequence ?? next!.n}, ${basis.kind},
      ${basis.reason ?? null}, ${ref}, ${eff}::date, ${JSON.stringify(changes)}::jsonb,
      ${sampleUserId(tenant, 'prudent-analyst')}::uuid)`;
}
/** A transaction's terms in the wire form a correction or amendment records them in. */
async function termsOf(tx: Tx, id: string): Promise<Record<string, string>> {
  const [row] = await tx.$queryRaw<{ t: Record<string, string> }[]>(Prisma.sql`
    SELECT jsonb_build_object('commodity', commodity, 'unit', unit, 'capitalDeployed', capital_deployed_kobo::text,
      'expectedVolume', trim_scale(expected_volume)::text, 'procurementPrice', procurement_price_kobo::text,
      'projectedSalePrice', projected_sale_price_kobo::text, 'startDate', to_char(start_date, 'YYYY-MM-DD'),
      'maturityDate', to_char(maturity_date, 'YYYY-MM-DD'), 'deviationThresholdBps', deviation_threshold_bps::text) AS t
      FROM transactions WHERE id = ${id}::uuid`);
  return row!.t;
}
/**
 * A change to `transaction`'s terms, recorded with `basis` in the same database transaction: the
 * record names exactly the terms that changed, old and new, as the API writes it.
 */
const amend = (tenant: string, transaction: string, set: string, basis: Basis | null) =>
  as(tenant, 'prudent', async (tx) => {
    const id = sampleTransactionId(tenant, transaction);
    const before = await termsOf(tx, id);
    const n = await tx.$executeRawUnsafe(
      `UPDATE transactions SET ${set}, updated_at = now() WHERE id = $1::uuid`,
      id,
    );
    if (basis) {
      const after = await termsOf(tx, id);
      const changes: Changes = {};
      for (const k of Object.keys(after))
        if (after[k] !== before[k]) changes[k] = { from: before[k]!, to: after[k]! };
      await record(tx, tenant, transaction, basis, undefined, changes);
    }
    return n;
  });
const correction = (reason = 'Typed from the wrong term sheet'): Basis => ({ kind: 'correction', reason });

describe('transaction terms', () => {
  it('change only with a recorded correction or amendment, whoever writes them', async () => {
    await expect(
      amend(t1, ALPHA, 'procurement_price_kobo = procurement_price_kobo + 1', null),
    ).rejects.toThrow(/recorded as a correction or an amendment/);
    await expect(
      ownerDb.$executeRaw`UPDATE transactions SET deviation_threshold_bps = 1500
        WHERE id = ${sampleTransactionId(t1, ALPHA)}::uuid`,
    ).rejects.toThrow(/recorded as a correction or an amendment/);
    expect(await amend(t1, ALPHA, 'deviation_threshold_bps = 1500', correction())).toBe(1);
    expect(
      await amend(t1, ALPHA, `maturity_date = '2027-04-30'`, {
        kind: 'amendment',
        reference: 'IA-ALPHA-2026-001/A1',
        effectiveDate: '2026-12-26',
      }),
    ).toBe(1);
  });

  it('are recorded in order, on the database clock, with the basis their kind needs', async () => {
    const rows = await as(
      t1,
      'prudent',
      (tx) =>
        tx.$queryRaw<{ sequence: number; kind: string; stamped: boolean }[]>`
        SELECT sequence, kind, made_at <= now() AS stamped FROM transaction_amendments
         WHERE transaction_id = ${sampleTransactionId(t1, ALPHA)}::uuid ORDER BY sequence`,
    );
    expect(rows).toEqual([
      { sequence: 1, kind: 'correction', stamped: true },
      { sequence: 2, kind: 'amendment', stamped: true },
    ]);
    await expect(as(t1, 'prudent', (tx) => record(tx, t1, ALPHA, correction(), 5))).rejects.toThrow(
      /in order without gaps/,
    );
    await expect(
      as(t1, 'prudent', (tx) =>
        record(tx, t1, ALPHA, { kind: 'amendment', reference: 'A2', effectiveDate: null! }),
      ),
    ).rejects.toThrow(/transaction_amendments_basis/);
    await expect(
      as(t1, 'prudent', (tx) => record(tx, t1, ALPHA, { kind: 'correction', reason: null! })),
    ).rejects.toThrow(/transaction_amendments_basis/);
  });

  it('keep the reference and currency for good', async () => {
    await expect(amend(t1, ALPHA, `reference = 'TX-RENAMED'`, correction())).rejects.toThrow(
      /reference and currency never change/,
    );
    await expect(amend(t1, ALPHA, `currency = 'USD'`, correction())).rejects.toThrow(
      /reference and currency never change/,
    );
  });

  it('fix the commodity, unit and start date once a report or repayment exists', async () => {
    // Alpha has a repayment: locked.
    await expect(amend(t1, ALPHA, `commodity = 'Sesame seed'`, correction())).rejects.toThrow(
      /fixed once a report/,
    );
    // Horizon has neither: correctable, until a report is drafted against it.
    expect(await amend(t1, HORIZON, `commodity = 'Soya beans'`, correction())).toBe(1);
    const analyst = sampleUserId(t1, 'prudent-analyst');
    await as(
      t1,
      'prudent',
      (tx) => tx.$executeRaw`
      INSERT INTO monitoring_reports (id, tenant_id, transaction_id, reference, revision, period_start, period_end,
        visit_dates, site_location, summary, contributor_user_ids, created_by_user_id)
      VALUES (${randomUUID()}::uuid, ${t1}::uuid, ${sampleTransactionId(t1, HORIZON)}::uuid, 'PMR-2026-9001', 1,
        '2026-12-01', '2026-12-20', ARRAY['2026-12-10']::date[], 'Kano', 'Draft.', ARRAY[${analyst}]::uuid[],
        ${analyst}::uuid)`,
    );
    await expect(amend(t1, HORIZON, `unit = 'bag'`, correction())).rejects.toThrow(/fixed once a report/);
  });

  it('never move the maturity before what has already happened, or under an open milestone', async () => {
    // Alpha's seeded repayment was received on 2026-12-01.
    await expect(amend(t1, ALPHA, `maturity_date = '2026-11-30'`, correction())).rejects.toThrow(
      /repayment was received on 2026-12-01/,
    );
    // Horizon's draft report covers a period ending 2026-12-20.
    await expect(amend(t1, HORIZON, `maturity_date = '2026-12-19'`, correction())).rejects.toThrow(
      /period ending 2026-12-20/,
    );
    await as(
      t1,
      'prudent',
      (tx) => tx.$executeRaw`
      INSERT INTO milestones (id, tenant_id, transaction_id, kind, title, due_date, target_amount_kobo, created_by_user_id)
      VALUES (${randomUUID()}::uuid, ${t1}::uuid, ${sampleTransactionId(t1, ALPHA)}::uuid, 'repayment',
        'Half repaid', '2027-03-15', 5000000000, ${sampleUserId(t1, 'prudent-analyst')}::uuid)`,
    );
    await expect(amend(t1, ALPHA, `maturity_date = '2027-03-01'`, correction())).rejects.toThrow(
      /milestone "Half repaid" is due after the new maturity date/,
    );
  });

  it('never cut the capital below what was repaid or what an open milestone targets', async () => {
    // ₦20m repaid; the milestone above targets ₦50m.
    await expect(amend(t1, ALPHA, `capital_deployed_kobo = 1999999999`, correction())).rejects.toThrow(
      /below principal already repaid/,
    );
    await expect(amend(t1, ALPHA, `capital_deployed_kobo = 4000000000`, correction())).rejects.toThrow(
      /milestone "Half repaid" targets more than the new capital/,
    );
  });

  it('refuse a record that does not name the change, or names it with the wrong values', async () => {
    const id = sampleTransactionId(t1, ALPHA);
    const raise = (changes: (before: Record<string, string>) => Changes) =>
      as(t1, 'prudent', async (tx) => {
        const before = await termsOf(tx, id);
        await record(tx, t1, ALPHA, correction(), undefined, changes(before));
        return tx.$executeRaw`UPDATE transactions SET procurement_price_kobo = procurement_price_kobo + 1 WHERE id = ${id}::uuid`;
      });
    const next = (b: Record<string, string>) => String(BigInt(b.procurementPrice!) + 1n);
    // Another term recorded in its place.
    await expect(
      raise((b) => ({ deviationThresholdBps: { from: b.deviationThresholdBps!, to: '9999' } })),
    ).rejects.toThrow(/naming each changed term/);
    // The right term with a wrong old value, and with an extra term that did not change.
    await expect(raise((b) => ({ procurementPrice: { from: '1', to: next(b) } }))).rejects.toThrow(
      /naming each changed term/,
    );
    await expect(
      raise((b) => ({
        procurementPrice: { from: b.procurementPrice!, to: next(b) },
        unit: { from: b.unit!, to: 'bag' },
      })),
    ).rejects.toThrow(/naming each changed term/);
    // Named exactly: accepted, as the history's third entry on Alpha.
    const ok = await raise((b) => ({ procurementPrice: { from: b.procurementPrice!, to: next(b) } }));
    expect(ok).toBe(1);
  });

  it('never reopen an obligation of an archived organization', async () => {
    const tenant = await newTenant(ownerDb, 'amend-archived');
    await seedSampleData(ownerDb, tenant, 'unused');
    const txId = sampleTransactionId(tenant, HORIZON);
    await as(tenant, 'prudent', async (tx) => {
      await tx.$executeRaw`
        INSERT INTO principal_repayments (id, tenant_id, transaction_id, amount_kobo, received_on, reference, recorded_by_user_id)
        SELECT ${randomUUID()}::uuid, tenant_id, id, capital_deployed_kobo, '2026-12-20', 'RCPT-ALL', ${sampleUserId(tenant, 'prudent-analyst')}::uuid
          FROM transactions WHERE id = ${txId}::uuid`;
      await tx.$executeRaw`UPDATE organizations SET status = 'archived' WHERE id = ${sampleOrgId(tenant, 'horizon')}::uuid`;
    });
    await expect(
      amend(tenant, HORIZON, 'capital_deployed_kobo = capital_deployed_kobo + 1', correction()),
    ).rejects.toThrow(/archived organization "Horizon Trading"/);
    // Correcting a term that reopens nothing stays possible.
    expect(await amend(tenant, HORIZON, 'deviation_threshold_bps = 1200', correction())).toBe(1);
  });
});

describe('the amendment history', () => {
  it('is read by Prudent and both parties, and nobody else', async () => {
    const count = (tenant: string, org: OrgKey) =>
      as(
        tenant,
        org,
        (tx) =>
          tx.$queryRaw<unknown[]>`SELECT 1 FROM transaction_amendments
          WHERE transaction_id = ${sampleTransactionId(t1, ALPHA)}::uuid`,
      ).then((r) => r.length);
    expect([
      await count(t1, 'prudent'),
      await count(t1, 'investor-a'),
      await count(t1, 'alpha'),
      await count(t1, 'investor-b'),
      await count(t1, 'horizon'),
      await count(t2, 'prudent'),
    ]).toEqual([3, 3, 3, 0, 0, 0]);
  });

  it('is written only by Prudent, only on its own tenant, and never changed or deleted', async () => {
    await expect(as(t1, 'alpha', (tx) => record(tx, t1, ALPHA, correction()))).rejects.toThrow(
      /row-level security/,
    );
    // Tenant 2's Prudent naming tenant 1's transaction.
    await expect(
      as(
        t2,
        'prudent',
        (tx) => tx.$executeRaw`
        INSERT INTO transaction_amendments (id, tenant_id, transaction_id, sequence, kind, reason, changes, made_by_user_id)
        VALUES (${randomUUID()}::uuid, ${t2}::uuid, ${sampleTransactionId(t1, ALPHA)}::uuid, 3, 'correction', 'x',
          '{"a":1}'::jsonb, ${sampleUserId(t2, 'prudent-analyst')}::uuid)`,
      ),
    ).rejects.toThrow(/in its own tenant/);
    await expect(
      ownerDb.$executeRaw`UPDATE transaction_amendments SET reason = 'rewritten' WHERE tenant_id = ${t1}::uuid`,
    ).rejects.toThrow(/append-only/);
    await expect(
      ownerDb.$executeRaw`DELETE FROM transaction_amendments WHERE tenant_id = ${t1}::uuid`,
    ).rejects.toThrow(/append-only/);
  });
});
