import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  type Tx,
  organizationScope,
  sampleOrgId,
  sampleUserId,
  seedSampleData,
  tenantScope,
  withOrganizationTx,
  withTenantTx,
} from '@ark-prudent/database';
import { app, newTenant, owner, worker } from './clients';

/**
 * Alert email preferences (ADR-041), as the REAL runtime roles with no WHERE clauses, so these prove
 * what the database alone enforces: a person reads and writes only their own preference, and the
 * subscriber list names only opted-in people of the current tenant who could sign in today.
 */
const ownerDb = owner();
const appDb = app(3);
const workerDb = worker();
let t1: string;
let t2: string;

beforeAll(async () => {
  t1 = await newTenant(ownerDb, 'prefs-1');
  t2 = await newTenant(ownerDb, 'prefs-2');
  await seedSampleData(ownerDb, t1, 'unused');
  await seedSampleData(ownerDb, t2, 'unused');
});
afterAll(async () => {
  await Promise.all([ownerDb.$disconnect(), appDb.$disconnect(), workerDb.$disconnect()]);
});

type OrgKey = Parameters<typeof sampleOrgId>[1];
/** As `person` of `org`, with the person named the way the API names them (app.user_id). */
const asPerson = <T>(tenant: string, org: OrgKey, person: string | null, fn: (tx: Tx) => Promise<T>) =>
  withOrganizationTx(appDb, organizationScope(tenantScope(tenant), sampleOrgId(tenant, org)), async (tx) => {
    if (person) await tx.$queryRaw`SELECT set_config('app.user_id', ${sampleUserId(tenant, person)}, true)`;
    return fn(tx);
  });
const optIn = (tenant: string, org: OrgKey, person: string, on = true) =>
  asPerson(
    tenant,
    org,
    person,
    (tx) =>
      tx.$executeRaw`
      INSERT INTO notification_preferences (user_id, tenant_id, alert_emails)
      VALUES (${sampleUserId(tenant, person)}::uuid, ${tenant}::uuid, ${on})
      ON CONFLICT (user_id) DO UPDATE SET alert_emails = EXCLUDED.alert_emails, updated_at = now()`,
  );
const visibleRows = (tenant: string, org: OrgKey, person: string | null) =>
  asPerson(
    tenant,
    org,
    person,
    (tx) => tx.$queryRaw<{ user_id: string }[]>`SELECT user_id::text FROM notification_preferences`,
  ).then((rows) => rows.map((r) => r.user_id));
const subscribers = (tenant: string) =>
  withTenantTx(
    appDb,
    tenantScope(tenant),
    (tx) =>
      tx.$queryRaw<{ user_id: string; organization_id: string; email: string }[]>`
      SELECT user_id::text, organization_id::text, email FROM prudent_alert_email_subscribers()`,
  );

describe('a person and their own preference', () => {
  it('is off by default: nobody is a subscriber until they opt in', async () => {
    expect(await subscribers(t1)).toEqual([]);
  });

  it('writes their own row, reads only their own, and sees nothing when the API names no person', async () => {
    await optIn(t1, 'investor-a', 'investor-a');
    await optIn(t1, 'alpha', 'alpha-user', false);
    expect(await visibleRows(t1, 'investor-a', 'investor-a')).toEqual([sampleUserId(t1, 'investor-a')]);
    expect(await visibleRows(t1, 'alpha', 'alpha-user')).toEqual([sampleUserId(t1, 'alpha-user')]);
    // Even Prudent's administrator reads nobody else's preference.
    expect(await visibleRows(t1, 'prudent', 'prudent-admin')).toEqual([]);
    // Fails closed: no app.user_id, no rows.
    expect(await visibleRows(t1, 'investor-a', null)).toEqual([]);
  });

  it("cannot write someone else's preference, nor turn theirs on or off", async () => {
    await expect(
      asPerson(
        t1,
        'investor-b',
        'investor-b',
        (tx) =>
          tx.$executeRaw`
          INSERT INTO notification_preferences (user_id, tenant_id, alert_emails)
          VALUES (${sampleUserId(t1, 'alpha-user')}::uuid, ${t1}::uuid, true)`,
      ),
    ).rejects.toThrow(/row-level security/);
    const changed = await asPerson(
      t1,
      'investor-b',
      'investor-b',
      (tx) =>
        tx.$executeRaw`UPDATE notification_preferences SET alert_emails = false
                      WHERE user_id = ${sampleUserId(t1, 'investor-a')}::uuid`,
    );
    expect(changed).toBe(0);
    expect((await subscribers(t1)).map((s) => s.user_id)).toEqual([sampleUserId(t1, 'investor-a')]);
  });

  it('cannot name a person of another tenant, even as itself', async () => {
    await expect(
      withOrganizationTx(
        appDb,
        organizationScope(tenantScope(t1), sampleOrgId(t1, 'investor-a')),
        async (tx) => {
          await tx.$queryRaw`SELECT set_config('app.user_id', ${sampleUserId(t2, 'investor-a')}, true)`;
          return tx.$executeRaw`
          INSERT INTO notification_preferences (user_id, tenant_id, alert_emails)
          VALUES (${sampleUserId(t2, 'investor-a')}::uuid, ${t1}::uuid, true)`;
        },
      ),
    ).rejects.toThrow(/outside this tenant/);
  });

  it('cannot delete a preference (turning it off is the way out), and the worker has no access at all', async () => {
    await expect(
      asPerson(t1, 'investor-a', 'investor-a', (tx) => tx.$executeRaw`DELETE FROM notification_preferences`),
    ).rejects.toThrow(/permission denied/);
    await expect(workerDb.$queryRaw`SELECT 1 FROM notification_preferences`).rejects.toThrow(
      /permission denied/,
    );
    await expect(workerDb.$queryRaw`SELECT * FROM prudent_alert_email_subscribers()`).rejects.toThrow(
      /permission denied/,
    );
  });
});

describe('prudent_alert_email_subscribers()', () => {
  it('names opted-in people of the CURRENT tenant only, with their organization and email', async () => {
    await optIn(t2, 'investor-b', 'investor-b');
    const t1Subs = await subscribers(t1);
    expect(t1Subs).toEqual([
      {
        user_id: sampleUserId(t1, 'investor-a'),
        organization_id: sampleOrgId(t1, 'investor-a'),
        email: expect.stringContaining('investor.a@') as unknown,
      },
    ]);
    expect((await subscribers(t2)).map((s) => s.user_id)).toEqual([sampleUserId(t2, 'investor-b')]);
    // No tenant set: nobody.
    expect(await appDb.$queryRaw<unknown[]>`SELECT * FROM prudent_alert_email_subscribers()`).toEqual([]);
  });

  it('drops a person who could not sign in: suspended membership, ended membership, suspended user', async () => {
    for (const [org, person] of [
      ['prudent', 'prudent-analyst'],
      ['horizon', 'horizon-user'],
      ['meridian', 'meridian-user'],
    ] as const)
      await optIn(t1, org, person);
    const by = sampleUserId(t1, 'prudent-admin');
    const ids = () => subscribers(t1).then((s) => s.map((r) => r.user_id).sort());
    expect(await ids()).toEqual(
      ['investor-a', 'prudent-analyst', 'horizon-user', 'meridian-user']
        .map((k) => sampleUserId(t1, k))
        .sort(),
    );
    await ownerDb.$executeRawUnsafe(
      `UPDATE organization_memberships SET status = 'suspended', status_reason = 'x',
              status_changed_by_user_id = '${by}' WHERE user_id = '${sampleUserId(t1, 'prudent-analyst')}'`,
    );
    await ownerDb.$executeRawUnsafe(
      `UPDATE organization_memberships SET status = 'ended', status_reason = 'x',
              status_changed_by_user_id = '${by}' WHERE user_id = '${sampleUserId(t1, 'horizon-user')}'`,
    );
    await ownerDb.$executeRawUnsafe(
      `UPDATE users SET status = 'suspended' WHERE id = '${sampleUserId(t1, 'meridian-user')}'`,
    );
    expect(await ids()).toEqual([sampleUserId(t1, 'investor-a')]);
  });
});
