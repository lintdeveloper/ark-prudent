import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  naira,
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
 * Every reference stays inside its row's tenant (ADR-035). A foreign key is checked without
 * row-level security, so on its own it accepts another tenant's row; the same-tenant triggers close
 * that for every writer. The catalog test makes the rule hold for foreign keys added later.
 */
const ownerDb = owner();
const appDb = app(2);
let A: string;
let B: string;
type Tx = Parameters<Parameters<typeof withOrganizationTx>[2]>[0];

afterAll(async () => {
  await Promise.all([ownerDb.$disconnect(), appDb.$disconnect()]);
});
beforeAll(async () => {
  A = await newTenant(ownerDb, 'integrity-a');
  await seedSampleData(ownerDb, A, 'unused');
  B = await newTenant(ownerDb, 'integrity-b');
  await seedSampleData(ownerDb, B, 'unused');
});

/**
 * Runs `write` as Prudent of tenant A and ALWAYS rolls back. A refusal test that commits leaves its
 * row behind the day its guard is removed for an injection proof; one such row, a cross-tenant
 * milestone, was found in the local database while writing this test.
 */
class RolledBack extends Error {}
async function asPrudentOfA(write: (tx: Tx) => Promise<unknown>): Promise<void> {
  try {
    await withOrganizationTx(
      appDb,
      organizationScope(tenantScope(A), sampleOrgId(A, 'prudent')),
      async (tx) => {
        await write(tx);
        throw new RolledBack('written, then rolled back');
      },
    );
  } catch (e) {
    if (e instanceof RolledBack) throw new Error('accepted (rolled back)', { cause: e });
    throw e;
  }
}
const txA = () => sampleTransactionId(A, 'TX-ALPHA-SESAME');
const txB = () => sampleTransactionId(B, 'TX-ALPHA-SESAME');
const adminA = () => sampleUserId(A, 'prudent-admin');
const adminB = () => sampleUserId(B, 'prudent-admin');
const CROSS = /outside this tenant|not in this tenant|in its own tenant|not visible in this tenant/;

describe('cross-tenant references written by the runtime role', () => {
  const cases: [string, (tx: Tx) => Promise<unknown>][] = [
    [
      'a manual alert on another tenant’s transaction',
      (
        tx,
      ) => tx.$executeRaw`INSERT INTO risk_alerts (id, tenant_id, transaction_id, rule, severity, title, detail, raised_by_user_id)
        VALUES (gen_random_uuid(), ${A}::uuid, ${txB()}::uuid, 'manual', 'high', 't', 'd', ${adminA()}::uuid)`,
    ],
    [
      'an alert raised by another tenant’s user',
      (
        tx,
      ) => tx.$executeRaw`INSERT INTO risk_alerts (id, tenant_id, transaction_id, rule, severity, title, detail, raised_by_user_id)
        VALUES (gen_random_uuid(), ${A}::uuid, ${txA()}::uuid, 'manual', 'high', 't', 'd', ${adminB()}::uuid)`,
    ],
    [
      'a transaction financed by another tenant’s investor',
      (
        tx,
      ) => tx.$executeRaw`INSERT INTO transactions (id, tenant_id, reference, investee_org_id, investee_org_type, investor_org_id,
          investor_org_type, commodity, unit, currency, capital_deployed_kobo, expected_volume, procurement_price_kobo,
          projected_sale_price_kobo, start_date, maturity_date, deviation_threshold_bps, created_by_user_id)
        VALUES (gen_random_uuid(), ${A}::uuid, 'TX-CROSS', ${sampleOrgId(A, 'alpha')}::uuid, 'investee',
                ${sampleOrgId(B, 'investor-a')}::uuid, 'investor', 'Maize', 'tonne', 'NGN', 1000, 10, 100, 120,
                '2026-12-01', '2027-06-30', 1000, ${adminA()}::uuid)`,
    ],
    [
      'a transaction created by another tenant’s user',
      (
        tx,
      ) => tx.$executeRaw`INSERT INTO transactions (id, tenant_id, reference, investee_org_id, investee_org_type, investor_org_id,
          investor_org_type, commodity, unit, currency, capital_deployed_kobo, expected_volume, procurement_price_kobo,
          projected_sale_price_kobo, start_date, maturity_date, deviation_threshold_bps, created_by_user_id)
        VALUES (gen_random_uuid(), ${A}::uuid, 'TX-CROSS-2', ${sampleOrgId(A, 'alpha')}::uuid, 'investee',
                ${sampleOrgId(A, 'investor-a')}::uuid, 'investor', 'Maize', 'tonne', 'NGN', 1000, 10, 100, 120,
                '2026-12-01', '2027-06-30', 1000, ${adminB()}::uuid)`,
    ],
    [
      'a repayment recorded by another tenant’s user',
      (
        tx,
      ) => tx.$executeRaw`INSERT INTO principal_repayments (id, tenant_id, transaction_id, amount_kobo, received_on, reference, recorded_by_user_id)
        VALUES (gen_random_uuid(), ${A}::uuid, ${txA()}::uuid, ${naira(1)}, '2026-12-10', 'R-CROSS', ${adminB()}::uuid)`,
    ],
    [
      'a repayment on another tenant’s transaction',
      (
        tx,
      ) => tx.$executeRaw`INSERT INTO principal_repayments (id, tenant_id, transaction_id, amount_kobo, received_on, reference, recorded_by_user_id)
        VALUES (gen_random_uuid(), ${A}::uuid, ${txB()}::uuid, ${naira(1)}, '2026-12-10', 'R-CROSS-2', ${adminA()}::uuid)`,
    ],
    [
      'a recommendation created by another tenant’s user',
      (
        tx,
      ) => tx.$executeRaw`INSERT INTO recommendations (id, tenant_id, transaction_id, title, action, priority, responsible_party, created_by_user_id)
        VALUES (gen_random_uuid(), ${A}::uuid, ${txA()}::uuid, 'x', 'y', 'low', 'prudent', ${adminB()}::uuid)`,
    ],
    [
      'a milestone set by another tenant’s user',
      (
        tx,
      ) => tx.$executeRaw`INSERT INTO milestones (id, tenant_id, transaction_id, kind, title, due_date, created_by_user_id)
        VALUES (gen_random_uuid(), ${A}::uuid, ${txA()}::uuid, 'activity', 't', '2027-01-31', ${adminB()}::uuid)`,
    ],
    [
      'a report drafted by another tenant’s user',
      (
        tx,
      ) => tx.$executeRaw`INSERT INTO monitoring_reports (id, tenant_id, transaction_id, reference, revision, status, period_start,
          period_end, visit_dates, site_location, summary, findings, created_by_user_id)
        VALUES (gen_random_uuid(), ${A}::uuid, ${txA()}::uuid, 'MR-CROSS', 1, 'draft', '2026-12-01', '2026-12-10',
                ARRAY['2026-12-05']::date[], 's', 's', '[]'::jsonb, ${adminB()}::uuid)`,
    ],
    [
      'a membership for another tenant’s user',
      (
        tx,
      ) => tx.$executeRaw`INSERT INTO organization_memberships (id, tenant_id, organization_id, organization_type, user_id, role)
        VALUES (gen_random_uuid(), ${A}::uuid, ${sampleOrgId(A, 'prudent')}::uuid, 'prudent',
                ${sampleUserId(B, 'prudent-verifier')}::uuid, 'prudent_verifier')`,
    ],
  ];
  it.each(cases)('refuses %s', async (_label, write) => {
    await expect(asPrudentOfA(write)).rejects.toThrow(CROSS);
  });

  it('refuses an UPDATE that repoints a reference across tenants, as the owner too', async () => {
    const [m] = await ownerDb.$queryRaw<{ id: string }[]>`SELECT id::text FROM organizations
      WHERE tenant_id = ${A}::uuid AND type = 'investor' LIMIT 1`;
    await expect(
      ownerDb.$transaction(async (tx) => {
        await tx.$executeRaw`UPDATE organizations SET verified_by_user_id = ${adminB()}::uuid WHERE id = ${m!.id}::uuid`;
        throw new Error('accepted (rolled back)');
      }),
    ).rejects.toThrow(/organizations.verified_by_user_id refers to a users row outside this tenant/);
  });
});

describe('the catalog: no foreign key can cross a tenant', () => {
  it('every foreign key carries tenant_id, is pinned to the same transaction, or is guarded by a trigger', async () => {
    const fks = await ownerDb.$queryRaw<
      { child: string; cols: string[]; parent: string; pcols: string[]; name: string }[]
    >`
      SELECT c.conname AS name, c.conrelid::regclass::text AS child, c.confrelid::regclass::text AS parent,
             ARRAY(SELECT a.attname::text FROM unnest(c.conkey) WITH ORDINALITY k(n, o)
                     JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = k.n ORDER BY o) AS cols,
             ARRAY(SELECT a.attname::text FROM unnest(c.confkey) WITH ORDINALITY k(n, o)
                     JOIN pg_attribute a ON a.attrelid = c.confrelid AND a.attnum = k.n ORDER BY o) AS pcols
        FROM pg_constraint c
       WHERE c.contype = 'f' AND c.connamespace = 'public'::regnamespace`;
    const tenantTables = new Set(
      (
        await ownerDb.$queryRaw<{ t: string }[]>`SELECT table_name::text AS t FROM information_schema.columns
          WHERE table_schema = 'public' AND column_name = 'tenant_id'`
      ).map((r) => r.t),
    );
    const guarded = new Set(
      (
        await ownerDb.$queryRaw<{ t: string; args: string }[]>`
          SELECT tgrelid::regclass::text AS t, encode(tgargs, 'escape') AS args FROM pg_trigger
           WHERE tgname LIKE '%\\_same\\_tenant' AND NOT tgisinternal`
      ).flatMap(({ t, args }) => {
        const parts = args.split('\\000').filter(Boolean);
        return parts.filter((_, i) => i % 2 === 0).map((col) => `${t}.${col}`);
      }),
    );
    expect(fks.length).toBeGreaterThan(60);
    const open = fks.filter(({ child, cols, parent, pcols }) => {
      if (!tenantTables.has(child) || !tenantTables.has(parent)) return false; // not tenant data
      if (cols.includes('tenant_id')) return false; // the key itself pins the tenant
      const col = cols[pcols.indexOf('id')]!;
      if (cols.length > 1 && cols.includes('transaction_id') && parent !== 'transactions') return false; // same transaction
      return !guarded.has(`${child}.${col}`);
    });
    expect(open.map((f) => f.name)).toEqual([]);
  });
});
