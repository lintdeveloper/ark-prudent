import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  Prisma,
  naira,
  organizationScope,
  sampleOrgId,
  sampleTransactionId,
  sampleUserId,
  seedSampleData,
  tenantScope,
  withOrganizationTx,
  withTenantTx,
} from '@ark-prudent/database';
import { app, newTenant, owner } from './clients';

/**
 * Record-level row-level security and the money / access guards, exercised as the REAL runtime
 * role (prudent_app) with no WHERE clauses: whatever these queries return is what RLS alone allows.
 * The service layer adds its own scoping on top; these tests prove the second line on its own.
 */
const ownerDb = owner();
const appDb = app(4);
let t1: string;
let t2: string;

beforeAll(async () => {
  t1 = await newTenant(ownerDb, 'book-1');
  t2 = await newTenant(ownerDb, 'book-2');
  await seedSampleData(ownerDb, t1, 'unused');
  await seedSampleData(ownerDb, t2, 'unused');
});
afterAll(async () => {
  await Promise.all([ownerDb.$disconnect(), appDb.$disconnect()]);
});

type OrgKey = Parameters<typeof sampleOrgId>[1];
/** A sample organization key, or `{ id }` for a raw organization id (e.g. one from another tenant). */
type OrgRef = OrgKey | { id: string };
const orgIdOf = (tenant: string, org: OrgRef) =>
  typeof org === 'string' ? sampleOrgId(tenant, org) : org.id;
const as = <T>(tenant: string, org: OrgRef, fn: Parameters<typeof withOrganizationTx<T>>[2]) =>
  withOrganizationTx(appDb, organizationScope(tenantScope(tenant), orgIdOf(tenant, org)), fn);
const references = (tenant: string, org: OrgRef) =>
  as(tenant, org, (tx) =>
    tx.$queryRaw<{ reference: string }[]>`SELECT reference FROM transactions ORDER BY reference`.then((r) =>
      r.map((x) => x.reference),
    ),
  );

describe('record-level RLS on transactions (prudent_app, no WHERE clause)', () => {
  it('shows an investor exactly the transactions it holds an access grant for', async () => {
    expect(await references(t1, 'investor-a')).toEqual(['TX-ALPHA-SESAME', 'TX-HORIZON-SOYBEANS']);
    expect(await references(t1, 'investor-b')).toEqual(['TX-MERIDIAN-LITHIUM']);
  });

  it('shows an investee only its own transactions', async () => {
    expect(await references(t1, 'alpha')).toEqual(['TX-ALPHA-SESAME']);
    expect(await references(t1, 'meridian')).toEqual(['TX-MERIDIAN-LITHIUM']);
  });

  it('shows Prudent the whole book of its own tenant', async () => {
    expect(await references(t1, 'prudent')).toHaveLength(3);
  });

  it('hides repayments of transactions the organization cannot see', async () => {
    const repaymentsSeen = (org: OrgKey) =>
      as(
        t1,
        org,
        (tx) => tx.$queryRaw<{ reference: string }[]>`SELECT reference FROM principal_repayments ORDER BY 1`,
      );
    expect((await repaymentsSeen('investor-b')).map((r) => r.reference)).toEqual(['RCPT-MERIDIAN-001']);
    expect((await repaymentsSeen('prudent')).map((r) => r.reference)).toEqual([
      'RCPT-ALPHA-001',
      'RCPT-MERIDIAN-001',
    ]);
  });

  it('shows an investee which investors hold access to its records, and nothing else', async () => {
    const grants = await as(
      t1,
      'alpha',
      (tx) =>
        tx.$queryRaw<
          { agreement_reference: string }[]
        >`SELECT agreement_reference FROM transaction_access_grants`,
    );
    expect(grants.map((g) => g.agreement_reference)).toEqual(['IA-ALPHA-2026-001']);
  });

  it('fails closed: a tenant transaction with NO organization set sees no monitoring records', async () => {
    const n = await withTenantTx(
      appDb,
      tenantScope(t1),
      (tx) =>
        tx.$queryRaw<
          { n: bigint }[]
        >`SELECT (SELECT count(*) FROM transactions) + (SELECT count(*) FROM transaction_access_grants)
                                          + (SELECT count(*) FROM principal_repayments) AS n`,
    );
    expect(Number(n[0]!.n)).toBe(0);
  });

  it('keeps tenants apart: an organization id from tenant 2 opens nothing in tenant 1', async () => {
    expect(await references(t1, { id: sampleOrgId(t2, 'prudent') })).toEqual([]);
    expect(await references(t2, 'investor-a')).toEqual(['TX-ALPHA-SESAME', 'TX-HORIZON-SOYBEANS']);
    const crossIds = await as(
      t2,
      'prudent',
      (tx) =>
        tx.$queryRaw<
          unknown[]
        >`SELECT 1 FROM transactions WHERE id = ${sampleTransactionId(t1, 'TX-ALPHA-SESAME')}::uuid`,
    );
    expect(crossIds).toEqual([]);
  });
});

describe('writes are Prudent-only, whatever path they take', () => {
  it('refuses a repayment written in an investor context', async () => {
    await expect(
      as(
        t1,
        'investor-a',
        (tx) =>
          tx.$executeRaw`INSERT INTO principal_repayments (id, tenant_id, transaction_id, amount_kobo, received_on, reference, recorded_by_user_id)
          VALUES (gen_random_uuid(), ${t1}::uuid, ${sampleTransactionId(t1, 'TX-ALPHA-SESAME')}::uuid, 100, '2026-12-24',
                  'FORGED-1', ${sampleUserId(t1, 'investor-a')}::uuid)`,
      ),
    ).rejects.toThrow(/row-level security/);
  });

  it("refuses an investee revoking its investor's access (the obligation guard fires first)", async () => {
    await expect(
      as(
        t1,
        'alpha',
        (tx) =>
          tx.$executeRaw`UPDATE transaction_access_grants SET status = 'ended', ended_at = now(),
                         ended_by_user_id = ${sampleUserId(t1, 'alpha-user')}::uuid, end_reason = 'revoked by investee'`,
      ),
    ).rejects.toThrow(/principal is outstanding/);
  });

  it('refuses an investee changing its grant at all, even harmlessly (RLS write check on its own)', async () => {
    // A no-op update passes every trigger rule, so only the RLS write check can refuse it.
    await expect(
      as(t1, 'alpha', (tx) => tx.$executeRaw`UPDATE transaction_access_grants SET status = status`),
    ).rejects.toThrow(/row-level security/);
    // The same statement as Prudent is allowed, proving the refusal above is about WHO, not WHAT.
    expect(
      await as(t1, 'prudent', (tx) => tx.$executeRaw`UPDATE transaction_access_grants SET status = status`),
    ).toBe(3);
  });
});

describe('investor access cannot end while the obligation is open', () => {
  const endGrant = (tenant: string, reference: string) =>
    as(
      tenant,
      'prudent',
      (tx) =>
        tx.$executeRaw`UPDATE transaction_access_grants SET status = 'ended', end_kind = 'access_ended', ended_at = now(),
                       ended_by_user_id = ${sampleUserId(tenant, 'prudent-admin')}::uuid, end_reason = 'obligation discharged'
                     WHERE transaction_id = ${sampleTransactionId(tenant, reference)}::uuid`,
    );

  it('refuses ending access by shortening the grant window: access ends by status, which records who and why', async () => {
    await expect(
      as(
        t1,
        'prudent',
        (tx) =>
          tx.$executeRaw`UPDATE transaction_access_grants SET effective_to = now() + interval '1 minute'
                       WHERE transaction_id = ${sampleTransactionId(t1, 'TX-ALPHA-SESAME')}::uuid`,
      ),
    ).rejects.toThrow(/not by shortening its window/);
  });

  it('refuses even Prudent while principal is outstanding, and refuses the schema owner too', async () => {
    await expect(endGrant(t1, 'TX-ALPHA-SESAME')).rejects.toThrow(/principal is outstanding/);
    await expect(
      ownerDb.$executeRaw`UPDATE transaction_access_grants SET status = 'ended', ended_at = now(),
         ended_by_user_id = ${sampleUserId(t1, 'prudent-admin')}::uuid, end_reason = 'x'
       WHERE transaction_id = ${sampleTransactionId(t1, 'TX-ALPHA-SESAME')}::uuid`,
    ).rejects.toThrow(/principal is outstanding/);
  });

  it('allows Prudent to end it once the principal is repaid, after which the investor loses sight of it', async () => {
    const tenant = await newTenant(ownerDb, 'discharge');
    await seedSampleData(ownerDb, tenant, 'unused');
    await as(
      tenant,
      'prudent',
      (tx) =>
        tx.$executeRaw`INSERT INTO principal_repayments (id, tenant_id, transaction_id, amount_kobo, received_on, reference, recorded_by_user_id)
        VALUES (gen_random_uuid(), ${tenant}::uuid, ${sampleTransactionId(tenant, 'TX-HORIZON-SOYBEANS')}::uuid,
                ${naira(50_000_000)}, '2026-12-24', 'RCPT-HORIZON-FULL', ${sampleUserId(tenant, 'prudent-admin')}::uuid)`,
    );
    expect(await endGrant(tenant, 'TX-HORIZON-SOYBEANS')).toBe(1);
    expect(await references(tenant, 'investor-a')).toEqual(['TX-ALPHA-SESAME']);
    // ...and an ended grant stays ended.
    await expect(
      as(
        tenant,
        'prudent',
        (tx) =>
          tx.$executeRaw`UPDATE transaction_access_grants SET status = 'active', ended_at = NULL, ended_by_user_id = NULL, end_reason = NULL
                       WHERE transaction_id = ${sampleTransactionId(tenant, 'TX-HORIZON-SOYBEANS')}::uuid`,
      ),
    ).rejects.toThrow(/ended access grant cannot change/);
  });
});

describe('the repayment ledger (database arbiter)', () => {
  const repay = (tenant: string, amount: bigint, reference: string) =>
    as(
      tenant,
      'prudent',
      (tx) =>
        tx.$executeRaw`INSERT INTO principal_repayments (id, tenant_id, transaction_id, amount_kobo, received_on, reference, recorded_by_user_id)
        VALUES (gen_random_uuid(), ${tenant}::uuid, ${sampleTransactionId(tenant, 'TX-ALPHA-SESAME')}::uuid,
                ${amount}, '2026-12-24', ${reference}, ${sampleUserId(tenant, 'prudent-admin')}::uuid)`,
    );
  const repaid = async (tenant: string) =>
    BigInt(
      (
        await ownerDb.$queryRaw<
          { s: string }[]
        >`SELECT COALESCE(SUM(amount_kobo), 0)::text AS s FROM principal_repayments
          WHERE transaction_id = ${sampleTransactionId(tenant, 'TX-ALPHA-SESAME')}::uuid`
      )[0]!.s,
    );

  it('refuses a repayment that would take outstanding principal below zero', async () => {
    const tenant = await newTenant(ownerDb, 'over');
    await seedSampleData(ownerDb, tenant, 'unused');
    await expect(repay(tenant, naira(80_000_001), 'TOO-MUCH')).rejects.toThrow(
      /exceeds outstanding principal/,
    );
    expect(await repaid(tenant)).toBe(naira(20_000_000));
    expect(await repay(tenant, naira(80_000_000), 'EXACT')).toBe(1); // paying it off exactly is fine
  });

  it('serialises concurrent repayments: two ₦50m payments against ₦80m outstanding, exactly one lands', async () => {
    const tenant = await newTenant(ownerDb, 'race');
    await seedSampleData(ownerDb, tenant, 'unused');
    const results = await Promise.allSettled([
      repay(tenant, naira(50_000_000), 'RACE-1'),
      repay(tenant, naira(50_000_000), 'RACE-2'),
    ]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(results.filter((r) => r.status === 'rejected')).toHaveLength(1);
    expect(await repaid(tenant)).toBe(naira(70_000_000)); // 20 seeded + 50, never 120
  });

  it('is append-only for every role, the owner included', async () => {
    await expect(
      ownerDb.$executeRaw`UPDATE principal_repayments SET amount_kobo = 1 WHERE tenant_id = ${t1}::uuid`,
    ).rejects.toThrow(/append-only/);
    await expect(
      ownerDb.$executeRaw`DELETE FROM principal_repayments WHERE tenant_id = ${t1}::uuid`,
    ).rejects.toThrow(/append-only/);
  });
});

describe('structural invariants', () => {
  it('knows an organization by a lowercase type, and refuses the old uppercase kind', async () => {
    const [row] = await ownerDb.$queryRaw<{ type: string }[]>`
      SELECT type FROM organizations WHERE id = ${sampleOrgId(t1, 'investor-a')}::uuid`;
    expect(row?.type).toBe('investor');
    await expect(
      ownerDb.$executeRaw`INSERT INTO organizations (id, tenant_id, type, name)
        VALUES (gen_random_uuid(), ${t1}::uuid, 'INVESTOR', 'Old style')`,
    ).rejects.toThrow(/organizations_type_check/);
  });

  it('refuses a Prudent staff role inside an investor organization', async () => {
    await expect(
      ownerDb.$executeRaw`INSERT INTO users (id, tenant_id, external_id, display_name) VALUES (gen_random_uuid(), ${t1}::uuid, 'mixed-role', 'x')`.then(
        () =>
          ownerDb.$executeRaw`INSERT INTO organization_memberships (id, tenant_id, user_id, organization_id, organization_type, role)
            SELECT gen_random_uuid(), ${t1}::uuid, u.id, ${sampleOrgId(t1, 'investor-a')}::uuid, 'investor', 'prudent_admin'
              FROM users u WHERE u.tenant_id = ${t1}::uuid AND u.external_id = 'mixed-role'`,
      ),
    ).rejects.toThrow(/organization_memberships_role_fits_type/);
  });

  it('refuses moving a transaction to a different investor (which would silently move access)', async () => {
    await expect(
      as(
        t1,
        'prudent',
        (tx) =>
          tx.$executeRaw`UPDATE transactions SET investor_org_id = ${sampleOrgId(t1, 'investor-b')}::uuid
                       WHERE id = ${sampleTransactionId(t1, 'TX-ALPHA-SESAME')}::uuid`,
      ),
    ).rejects.toThrow(/cannot change/);
  });

  it('refuses an investee recorded as the investor', async () => {
    await expect(
      ownerDb.$executeRaw`INSERT INTO transactions (id, tenant_id, reference, investee_org_id, investor_org_id, commodity,
          capital_deployed_kobo, expected_volume, procurement_price_kobo, projected_sale_price_kobo, start_date, maturity_date,
          deviation_threshold_bps, created_by_user_id)
        VALUES (gen_random_uuid(), ${t1}::uuid, 'TX-BAD-PARTY', ${sampleOrgId(t1, 'alpha')}::uuid, ${sampleOrgId(t1, 'horizon')}::uuid,
          'Sesame', 100, 1, 1, 1, '2026-12-01', '2027-01-01', 1000, ${sampleUserId(t1, 'prudent-admin')}::uuid)`,
    ).rejects.toThrow(/foreign key/);
  });
});

describe('review hardening (S1/session-5)', () => {
  it('refuses directory writes from a non-Prudent context: no self-promotion, no blinding the investor', async () => {
    const tenant = await newTenant(ownerDb, 'escalate');
    await seedSampleData(ownerDb, tenant, 'unused');
    const promoted = await as(
      tenant,
      'alpha',
      (tx) =>
        tx.$executeRaw`UPDATE organization_memberships SET organization_id = ${sampleOrgId(tenant, 'prudent')}::uuid,
                       organization_type = 'prudent', role = 'prudent_admin'
                     WHERE user_id = ${sampleUserId(tenant, 'alpha-user')}::uuid`,
    );
    const suspended = await as(
      tenant,
      'alpha',
      (tx) =>
        tx.$executeRaw`UPDATE organizations SET status = 'suspended' WHERE id = ${sampleOrgId(tenant, 'investor-a')}::uuid`,
    );
    const usersTouched = await as(
      tenant,
      'alpha',
      (tx) => tx.$executeRaw`UPDATE users SET status = 'suspended'`,
    );
    expect({ promoted, suspended, usersTouched }).toEqual({ promoted: 0, suspended: 0, usersTouched: 0 });
    await expect(
      as(
        tenant,
        'alpha',
        (tx) =>
          tx.$executeRaw`INSERT INTO users (id, tenant_id, external_id, display_name) VALUES (gen_random_uuid(), ${tenant}::uuid, 'planted', 'x')`,
      ),
    ).rejects.toThrow(/row-level security/);
    const [m] = await ownerDb.$queryRaw<{ role: string }[]>`SELECT role FROM organization_memberships
      WHERE user_id = ${sampleUserId(tenant, 'alpha-user')}::uuid`;
    expect(m!.role).toBe('investee');
    expect(await references(tenant, 'investor-a')).toEqual(['TX-ALPHA-SESAME', 'TX-HORIZON-SOYBEANS']);
    // The same write from a Prudent context is allowed: the refusal is about WHO, not WHAT.
    expect(await as(tenant, 'prudent', (tx) => tx.$executeRaw`UPDATE users SET status = status`)).toBe(8);
  });

  it('records who ends access: a non-Prudent user, or Prudent staff of another tenant, cannot be named', async () => {
    const tenant = await newTenant(ownerDb, 'ender');
    await seedSampleData(ownerDb, tenant, 'unused');
    await as(
      tenant,
      'prudent',
      (tx) =>
        tx.$executeRaw`INSERT INTO principal_repayments (id, tenant_id, transaction_id, amount_kobo, received_on, reference, recorded_by_user_id)
        VALUES (gen_random_uuid(), ${tenant}::uuid, ${sampleTransactionId(tenant, 'TX-HORIZON-SOYBEANS')}::uuid,
                ${naira(50_000_000)}, '2026-12-24', 'FULL', ${sampleUserId(tenant, 'prudent-admin')}::uuid)`,
    );
    const endAs = (userId: string) =>
      ownerDb.$executeRaw`UPDATE transaction_access_grants SET status = 'ended', end_kind = 'access_ended', ended_at = now(), ended_by_user_id = ${userId}::uuid,
          end_reason = 'x' WHERE transaction_id = ${sampleTransactionId(tenant, 'TX-HORIZON-SOYBEANS')}::uuid`;
    await expect(endAs(sampleUserId(tenant, 'horizon-user'))).rejects.toThrow(/only active Prudent staff/);
    await expect(endAs(sampleUserId(t1, 'prudent-admin'))).rejects.toThrow(/only active Prudent staff/);
    expect(await endAs(sampleUserId(tenant, 'prudent-admin'))).toBe(1);
    // An ended grant must not be stranded by reopening the obligation.
    await expect(
      ownerDb.$executeRaw`UPDATE transactions SET capital_deployed_kobo = capital_deployed_kobo + 1
        WHERE id = ${sampleTransactionId(tenant, 'TX-HORIZON-SOYBEANS')}::uuid`,
    ).rejects.toThrow(/investor access has ended/);
  });

  it('re-seeding after the ledger moved on is a no-op, not an abort', async () => {
    const tenant = await newTenant(ownerDb, 'reseed');
    await seedSampleData(ownerDb, tenant, 'unused');
    await as(
      tenant,
      'prudent',
      (tx) =>
        tx.$executeRaw`INSERT INTO principal_repayments (id, tenant_id, transaction_id, amount_kobo, received_on, reference, recorded_by_user_id)
        VALUES (gen_random_uuid(), ${tenant}::uuid, ${sampleTransactionId(tenant, 'TX-ALPHA-SESAME')}::uuid,
                ${naira(80_000_000)}, '2026-12-24', 'PAID-OFF', ${sampleUserId(tenant, 'prudent-admin')}::uuid)`,
    );
    await expect(seedSampleData(ownerDb, tenant, 'unused')).resolves.toBeUndefined();
    const [n] = await ownerDb.$queryRaw<
      { n: bigint }[]
    >`SELECT count(*) AS n FROM principal_repayments WHERE tenant_id = ${tenant}::uuid`;
    expect(Number(n!.n)).toBe(3);
  });

  it('serialises an OVERLAPPING repayment: the second waits for the first lock, then is refused', async () => {
    const tenant = await newTenant(ownerDb, 'overlap');
    await seedSampleData(ownerDb, tenant, 'unused');
    const sql = (ref: string) =>
      Prisma.sql`INSERT INTO principal_repayments (id, tenant_id, transaction_id, amount_kobo, received_on, reference, recorded_by_user_id)
        VALUES (gen_random_uuid(), ${tenant}::uuid, ${sampleTransactionId(tenant, 'TX-ALPHA-SESAME')}::uuid,
                ${naira(50_000_000)}, '2026-12-24', ${ref}, ${sampleUserId(tenant, 'prudent-admin')}::uuid)`;
    // The first transaction inserts and then HOLDS its lock, so the two certainly overlap.
    const first = as(tenant, 'prudent', async (tx) => {
      await tx.$executeRaw(sql('HOLD-1'));
      await tx.$queryRaw`SELECT pg_sleep(0.8)::text`;
    });
    await new Promise((r) => setTimeout(r, 200));
    const started = Date.now();
    await expect(as(tenant, 'prudent', (tx) => tx.$executeRaw(sql('HOLD-2')))).rejects.toThrow(
      /exceeds outstanding principal/,
    );
    expect(Date.now() - started).toBeGreaterThan(400); // it waited for the first lock
    await first;
    const [s] = await ownerDb.$queryRaw<
      { s: string }[]
    >`SELECT SUM(amount_kobo)::text AS s FROM principal_repayments
      WHERE transaction_id = ${sampleTransactionId(tenant, 'TX-ALPHA-SESAME')}::uuid`;
    expect(s!.s).toBe(naira(70_000_000).toString());
  });
});
