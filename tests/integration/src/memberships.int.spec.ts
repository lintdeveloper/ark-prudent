import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  organizationScope,
  sampleId,
  sampleOrgId,
  sampleUserId,
  seedSampleData,
  tenantScope,
  withOrganizationTx,
} from '@ark-prudent/database';
import { app, newTenant, owner } from './clients';

/**
 * Membership lifecycle (ADR-032), as the real runtime role: what the database alone enforces when a
 * membership is suspended, reactivated, ended or re-roled.
 */
const ownerDb = owner();
const appDb = app(4);
let t: string;

beforeAll(async () => {
  t = await newTenant(ownerDb, 'members');
  await seedSampleData(ownerDb, t, 'unused');
});
afterAll(async () => {
  await Promise.all([ownerDb.$disconnect(), appDb.$disconnect()]);
});

type OrgKey = Parameters<typeof sampleOrgId>[1];
const as = <T>(tenant: string, org: OrgKey, fn: Parameters<typeof withOrganizationTx<T>>[2]) =>
  withOrganizationTx(appDb, organizationScope(tenantScope(tenant), sampleOrgId(tenant, org)), fn);
const membership = (tenant: string, key: string) => sampleId(tenant, `membership:${key}`);
const set = (tenant: string, key: string, sql: string, org: OrgKey = 'prudent') =>
  as(tenant, org, (tx) =>
    tx.$executeRawUnsafe(
      `UPDATE organization_memberships SET ${sql} WHERE id = $1::uuid`,
      membership(tenant, key),
    ),
  );
const by = (tenant: string) => `'${sampleUserId(tenant, 'prudent-admin')}'::uuid`;
const row = async (tenant: string, key: string) =>
  (
    await ownerDb.$queryRaw<
      { status: string; role: string; effective_to: Date | null; status_changed_at: Date | null }[]
    >`
      SELECT status, role, effective_to, status_changed_at FROM organization_memberships
       WHERE id = ${membership(tenant, key)}::uuid`
  )[0]!;

describe('a membership', () => {
  it('is changed only by Prudent', async () => {
    await expect(
      set(
        t,
        'investor-a',
        `status = 'suspended', status_reason = 'r', status_changed_by_user_id = ${by(t)}`,
        'investor-a',
      ),
    ).resolves.toBe(0);
    expect((await row(t, 'investor-a')).status).toBe('active');
  });

  it('records why, when and by whom its status changed', async () => {
    await expect(set(t, 'alpha-user', `status = 'suspended'`)).rejects.toThrow(/status_change_fields/);
    await set(
      t,
      'alpha-user',
      `status = 'suspended', status_reason = 'Left the company', status_changed_by_user_id = ${by(t)}`,
    );
    expect(await row(t, 'alpha-user')).toMatchObject({
      status: 'suspended',
      status_changed_at: expect.any(Date) as unknown,
    });
    await set(
      t,
      'alpha-user',
      `status = 'active', status_reason = 'Back', status_changed_by_user_id = ${by(t)}`,
    );
    expect((await row(t, 'alpha-user')).status).toBe('active');
  });

  it('closes its window when it ends, and an ended membership never changes again', async () => {
    await set(
      t,
      'horizon-user',
      `status = 'ended', status_reason = 'Offboarded', status_changed_by_user_id = ${by(t)}`,
    );
    const ended = await row(t, 'horizon-user');
    expect(ended.effective_to).not.toBeNull();
    expect(ended.effective_to!.getTime()).toBeLessThanOrEqual(Date.now() + 1000);
    await expect(set(t, 'horizon-user', `status = 'active'`)).rejects.toThrow(
      /an ended membership never changes/,
    );
    await expect(set(t, 'horizon-user', `role = 'investee'`)).rejects.toThrow(
      /an ended membership never changes/,
    );
  });

  it('never moves to another person, organization or start, and closes its window only by ending', async () => {
    await expect(
      set(t, 'investor-b', `organization_id = '${sampleOrgId(t, 'investor-a')}'::uuid`),
    ).rejects.toThrow(/person, organization and start never change/);
    await expect(set(t, 'investor-b', `user_id = '${sampleUserId(t, 'investor-a')}'::uuid`)).rejects.toThrow(
      /person, organization and start never change/,
    );
    await expect(set(t, 'investor-b', `effective_to = now() + interval '1 day'`)).rejects.toThrow(
      /only by ending/,
    );
  });

  it('keeps a role that fits its organization', async () => {
    await expect(set(t, 'investor-b', `role = 'prudent_admin'`)).rejects.toThrow(/role_fits_type/);
    await set(t, 'prudent-verifier', `role = 'prudent_analyst'`);
    expect((await row(t, 'prudent-verifier')).role).toBe('prudent_analyst');
  });
});

describe('the last administrator', () => {
  it('cannot be suspended, ended or demoted', async () => {
    const tenant = await newTenant(ownerDb, 'members-admin');
    await seedSampleData(ownerDb, tenant, 'unused');
    for (const sql of [
      `status = 'suspended', status_reason = 'r', status_changed_by_user_id = ${by(tenant)}`,
      `status = 'ended', status_reason = 'r', status_changed_by_user_id = ${by(tenant)}`,
      `role = 'prudent_analyst'`,
    ])
      await expect(set(tenant, 'prudent-admin', sql)).rejects.toThrow(/last active Prudent administrator/);
    // With a second administrator, one of them can step down.
    await set(tenant, 'prudent-analyst', `role = 'prudent_admin'`);
    await set(tenant, 'prudent-admin', `role = 'prudent_verifier'`);
    expect((await row(tenant, 'prudent-admin')).role).toBe('prudent_verifier');
  });

  it('survives two administrators demoting each other at the same moment', async () => {
    const tenant = await newTenant(ownerDb, 'members-race');
    await seedSampleData(ownerDb, tenant, 'unused');
    await set(tenant, 'prudent-analyst', `role = 'prudent_admin'`);
    // Each demotes the other. Without the lock, each would count the other as still an
    // administrator and both would commit, leaving none.
    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    let demoted!: () => void;
    const isDemoted = new Promise<void>((resolve) => (demoted = resolve));
    const first = as(tenant, 'prudent', async (tx) => {
      await tx.$executeRawUnsafe(
        `UPDATE organization_memberships SET role = 'prudent_analyst' WHERE id = $1::uuid`,
        membership(tenant, 'prudent-admin'),
      );
      demoted();
      await held;
    });
    await isDemoted;
    let settled = false;
    const second = set(tenant, 'prudent-analyst', `role = 'prudent_analyst'`).then(
      () => 'demoted',
      (e: Error) => e.message,
    );
    void second.finally(() => (settled = true));
    await new Promise((r) => setTimeout(r, 300));
    expect(settled).toBe(false); // waiting for the first demotion
    release();
    await first;
    expect(await second).toMatch(/last active Prudent administrator/);
    const admins = await ownerDb.$queryRaw<{ n: bigint }[]>`
      SELECT count(*) AS n FROM organization_memberships WHERE tenant_id = ${tenant}::uuid AND role = 'prudent_admin'`;
    expect(Number(admins[0]!.n)).toBe(1);
  });
});
