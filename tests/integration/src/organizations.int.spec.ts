import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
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
 * Organization profiles (ADR-031), exercised as the REAL runtime role (prudent_app) with no WHERE
 * clauses, so these prove what the database alone enforces: who reads and writes a profile, its
 * shape, one record per CAC registration, and the lifecycle.
 */
const ownerDb = owner();
const appDb = app(4);
let t1: string;
let t2: string;

beforeAll(async () => {
  t1 = await newTenant(ownerDb, 'orgs-1');
  t2 = await newTenant(ownerDb, 'orgs-2');
  await seedSampleData(ownerDb, t1, 'unused');
  await seedSampleData(ownerDb, t2, 'unused');
});
afterAll(async () => {
  await Promise.all([ownerDb.$disconnect(), appDb.$disconnect()]);
});

type OrgKey = Parameters<typeof sampleOrgId>[1];
const as = <T>(tenant: string, org: OrgKey, fn: Parameters<typeof withOrganizationTx<T>>[2]) =>
  withOrganizationTx(appDb, organizationScope(tenantScope(tenant), sampleOrgId(tenant, org)), fn);

let rc = 100000;
type Profile = {
  type?: string;
  name?: string;
  country?: string;
  registrationType?: string | null;
  registrationNumber?: string | null;
  commodities?: string[];
  contactEmail?: string | null;
};
function create(tenant: string, org: OrgKey, p: Profile = {}) {
  const id = randomUUID();
  const number = p.registrationNumber === undefined ? String(++rc) : p.registrationNumber;
  const type = p.registrationType === undefined ? 'RC' : p.registrationType;
  return as(tenant, org, async (tx) => {
    await tx.$executeRaw`
      INSERT INTO organizations (id, tenant_id, type, name, country, registration_type, registration_number,
        commodities, contact_email, created_by_user_id)
      VALUES (${id}::uuid, ${tenant}::uuid, ${p.type ?? 'investee'}, ${p.name ?? `Trader ${id.slice(0, 8)} Ltd`},
        ${p.country ?? 'NG'}, ${type}, ${number}, ${p.commodities ?? []}::varchar[], ${p.contactEmail ?? null},
        ${sampleUserId(tenant, 'prudent-analyst')}::uuid)`;
    return id;
  });
}
const update = (tenant: string, org: OrgKey, id: string, set: ReturnType<typeof String>) =>
  as(tenant, org, (tx) => tx.$executeRawUnsafe(`UPDATE organizations SET ${set} WHERE id = $1::uuid`, id));

describe('organization profiles', () => {
  it('are created only by Prudent', async () => {
    await expect(create(t1, 'alpha')).rejects.toThrow(/row-level security/);
    await expect(create(t1, 'investor-a', { type: 'investor' })).rejects.toThrow(/row-level security/);
    expect(await create(t1, 'prudent', { commodities: ['Sesame', 'Ginger'] })).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('hold one record per CAC registration: the type and the number together', async () => {
    await create(t1, 'prudent', { registrationType: 'RC', registrationNumber: '7654321' });
    await expect(
      create(t1, 'prudent', { registrationType: 'RC', registrationNumber: '7654321' }),
    ).rejects.toThrow(/organizations_registration_key/);
    // RC, BN and IT numbers overlap: the same digits under another type are another company.
    await create(t1, 'prudent', { registrationType: 'BN', registrationNumber: '7654321' });
    // And another workspace is another register.
    await create(t2, 'prudent', { registrationType: 'RC', registrationNumber: '7654321' });
  });

  it('carry a well-formed registration, contact and commodity list', async () => {
    await expect(create(t1, 'prudent', { registrationType: 'RC', registrationNumber: null })).rejects.toThrow(
      /organizations_registration_pair/,
    );
    await expect(create(t1, 'prudent', { registrationNumber: 'RC12345' })).rejects.toThrow(
      /organizations_registration_number/,
    );
    await expect(create(t1, 'prudent', { registrationType: 'XX' })).rejects.toThrow(
      /organizations_registration_type/,
    );
    await expect(create(t1, 'prudent', { country: 'GB' })).rejects.toThrow(
      /organizations_registration_is_nigerian/,
    );
    // A foreign investor has no CAC registration at all.
    await create(t1, 'prudent', {
      type: 'investor',
      country: 'GB',
      registrationType: null,
      registrationNumber: null,
    });
    await expect(create(t1, 'prudent', { type: 'investor', commodities: ['Sesame'] })).rejects.toThrow(
      /organizations_commodities_investee_only/,
    );
    await expect(create(t1, 'prudent', { contactEmail: 'not-an-email' })).rejects.toThrow(
      /organizations_contact_email/,
    );
  });

  it('record a verification only as a whole outcome: who, when, and a reference', async () => {
    const id = await create(t1, 'prudent');
    await expect(update(t1, 'prudent', id, `verified_at = now()`)).rejects.toThrow(
      /organizations_verification_fields/,
    );
    expect(
      await update(
        t1,
        'prudent',
        id,
        `verified_at = now(), verification_reference = 'CAC search 2026-12-26',
         verified_by_user_id = '${sampleUserId(t1, 'prudent-admin')}'`,
      ),
    ).toBe(1);
  });

  it('are seen by Prudent; by others only for themselves, Prudent and their counterparties', async () => {
    const seen = async (org: OrgKey) =>
      (
        await as(
          t1,
          org,
          (tx) =>
            tx.$queryRaw<
              { id: string }[]
            >`SELECT id::text FROM organizations WHERE type <> 'prudent' ORDER BY name`,
        )
      ).map((r) => r.id);
    const id = (k: OrgKey) => sampleOrgId(t1, k);
    const investorB = await seen('investor-b');
    expect(investorB.sort()).toEqual([id('investor-b'), id('meridian')].sort());
    expect(investorB).not.toContain(id('investor-a'));
    const alpha = await seen('alpha');
    expect(alpha.sort()).toEqual([id('alpha'), id('investor-a')].sort());
    expect(
      await as(
        t1,
        'investor-b',
        (tx) => tx.$queryRaw<unknown[]>`SELECT 1 FROM organizations WHERE type = 'prudent'`,
      ),
    ).toHaveLength(1);
    expect((await seen('prudent')).length).toBeGreaterThan(5);
  });

  it("are not readable without an organization scope, yet a new organization's member can still sign in", async () => {
    // S1/session-21: a tenant-only transaction used to see every organization. Now it sees only
    // Prudent's (public within the tenant). The membership lookup narrows to the caller's own
    // organization before reading it, and `id = prudent_current_org()` admits that row, so an
    // investee with no transaction yet is still reachable by its own member.
    const fresh = await create(t1, 'prudent', { name: 'Fresh Investee Ltd' });
    const tenantOnly = await withTenantTx(
      appDb,
      tenantScope(t1),
      (tx) => tx.$queryRaw<{ id: string; type: string }[]>`SELECT id::text, type FROM organizations`,
    );
    expect(tenantOnly.map((o) => o.type)).toEqual(['prudent']);
    const own = await withOrganizationTx(
      appDb,
      organizationScope(tenantScope(t1), fresh),
      (tx) => tx.$queryRaw<{ id: string }[]>`SELECT id::text FROM organizations WHERE id = ${fresh}::uuid`,
    );
    expect(own).toEqual([{ id: fresh }]);
    const other = await withOrganizationTx(
      appDb,
      organizationScope(tenantScope(t2), fresh),
      (tx) => tx.$queryRaw<{ id: string }[]>`SELECT id::text FROM organizations WHERE id = ${fresh}::uuid`,
    );
    expect(other).toEqual([]);
    // Narrowed to an unrelated investor, the new investee is invisible.
    const narrowed = await as(
      t1,
      'investor-b',
      (tx) => tx.$queryRaw<{ id: string }[]>`SELECT id::text FROM organizations WHERE id = ${fresh}::uuid`,
    );
    expect(narrowed).toEqual([]);
  });

  it('let a member keep its own contact details current, and nothing else about it', async () => {
    const alpha = sampleOrgId(t1, 'alpha');
    expect(
      await update(
        t1,
        'alpha',
        alpha,
        `contact_name = 'Amina Bello', contact_email = 'ops@alpha.example', updated_at = now()`,
      ),
    ).toBe(1);
    await expect(update(t1, 'alpha', alpha, `name = 'Alpha Holdings Ltd'`)).rejects.toThrow(
      /only Prudent changes/,
    );
    await expect(update(t1, 'alpha', alpha, `status = 'suspended'`)).rejects.toThrow(/only Prudent changes/);
    await expect(update(t1, 'alpha', alpha, `commodities = ARRAY['Cocoa']::varchar[]`)).rejects.toThrow(
      /only Prudent changes/,
    );
    // Another organization's record, even a counterparty's, is not theirs to touch.
    expect(await update(t1, 'alpha', sampleOrgId(t1, 'investor-a'), `contact_name = 'X'`)).toBe(0);
  });

  it('never change identity or type, and Prudent is never suspended', async () => {
    const id = await create(t1, 'prudent');
    await expect(update(t1, 'prudent', id, `type = 'investor'`)).rejects.toThrow(
      /identity and type never change/,
    );
    await expect(update(t1, 'prudent', sampleOrgId(t1, 'prudent'), `status = 'suspended'`)).rejects.toThrow(
      /organizations_prudent_active/,
    );
  });

  it('are archived only when nothing they are party to is still owed, and then never change', async () => {
    // Alpha owes ₦80m and Investor A finances it: neither can be archived.
    await expect(update(t1, 'prudent', sampleOrgId(t1, 'alpha'), `status = 'archived'`)).rejects.toThrow(
      /principal outstanding/,
    );
    await expect(update(t1, 'prudent', sampleOrgId(t1, 'investor-a'), `status = 'archived'`)).rejects.toThrow(
      /principal outstanding/,
    );
    const idle = await create(t1, 'prudent');
    expect(await update(t1, 'prudent', idle, `status = 'archived'`)).toBe(1);
    await expect(update(t1, 'prudent', idle, `status = 'active'`)).rejects.toThrow(
      /archived organization never changes/,
    );
    await expect(ownerDb.$executeRaw`DELETE FROM organizations WHERE id = ${idle}::uuid`).rejects.toThrow(
      /append-only/,
    );
  });

  it('take part in no new transaction while suspended, and their members see nothing', async () => {
    const tenant = await newTenant(ownerDb, 'orgs-suspended');
    await seedSampleData(ownerDb, tenant, 'unused');
    expect(await update(tenant, 'prudent', sampleOrgId(tenant, 'horizon'), `status = 'suspended'`)).toBe(1);
    await expect(
      as(
        tenant,
        'prudent',
        (tx) => tx.$executeRaw`
        INSERT INTO transactions (id, tenant_id, reference, investee_org_id, investor_org_id, commodity,
          capital_deployed_kobo, expected_volume, procurement_price_kobo, projected_sale_price_kobo, start_date,
          maturity_date, deviation_threshold_bps, created_by_user_id)
        VALUES (${randomUUID()}::uuid, ${tenant}::uuid, 'TX-SUSPENDED', ${sampleOrgId(tenant, 'horizon')}::uuid,
          ${sampleOrgId(tenant, 'investor-a')}::uuid, 'Soybeans', 100, 1, 1, 1, '2026-12-01', '2027-01-01', 1000,
          ${sampleUserId(tenant, 'prudent-admin')}::uuid)`,
      ),
    ).rejects.toThrow(/between active organizations/);
    const horizonSees = await as(
      tenant,
      'horizon',
      (tx) =>
        tx.$queryRaw<
          unknown[]
        >`SELECT 1 FROM transactions WHERE id = ${sampleTransactionId(tenant, 'TX-HORIZON-SOYBEANS')}::uuid`,
    );
    expect(horizonSees).toHaveLength(0);
    expect(await update(tenant, 'prudent', sampleOrgId(tenant, 'horizon'), `status = 'active'`)).toBe(1);
  });

  it('take part in no new transaction opened while they are being suspended', async () => {
    // The suspension holds the organization's row; the opening transaction must wait for it and
    // then see "suspended", not read the status committed before it and slip through.
    const tenant = await newTenant(ownerDb, 'orgs-race');
    await seedSampleData(ownerDb, tenant, 'unused');
    const horizon = sampleOrgId(tenant, 'horizon');
    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    let suspended!: () => void;
    const isSuspended = new Promise<void>((resolve) => (suspended = resolve));
    const suspension = as(tenant, 'prudent', async (tx) => {
      await tx.$executeRaw`UPDATE organizations SET status = 'suspended' WHERE id = ${horizon}::uuid`;
      suspended();
      await held;
    });
    await isSuspended;
    let opened = false;
    const opening = as(
      tenant,
      'prudent',
      (tx) => tx.$executeRaw`
        INSERT INTO transactions (id, tenant_id, reference, investee_org_id, investor_org_id, commodity,
          capital_deployed_kobo, expected_volume, procurement_price_kobo, projected_sale_price_kobo, start_date,
          maturity_date, deviation_threshold_bps, created_by_user_id)
        VALUES (${randomUUID()}::uuid, ${tenant}::uuid, 'TX-RACE', ${horizon}::uuid,
          ${sampleOrgId(tenant, 'investor-a')}::uuid, 'Soybeans', 100, 1, 1, 1, '2026-12-01', '2027-01-01', 1000,
          ${sampleUserId(tenant, 'prudent-admin')}::uuid)`,
    ).finally(() => (opened = true));
    const outcome = opening.then(
      () => 'opened',
      (e: Error) => e.message,
    );
    await new Promise((r) => setTimeout(r, 300));
    expect(opened).toBe(false); // waiting on the suspension's lock
    release();
    await suspension;
    expect(await outcome).toMatch(/between active organizations/);
  });
});
