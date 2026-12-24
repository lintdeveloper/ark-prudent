import { createHash, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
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
 * The database's half of invitations (ADR-013 §7): who may write them, what a row may contain, and
 * the two SECURITY DEFINER functions that are the only way an outsider gains a user and membership.
 * Run as the real runtime roles, so whatever passes here is what the grants and policies allow.
 */
const ownerDb = owner();
const appDb = app(4);
const workerDb = worker();
let t: string;
let other: string;

beforeAll(async () => {
  t = await newTenant(ownerDb, 'inv');
  other = await newTenant(ownerDb, 'inv-other');
  await seedSampleData(ownerDb, t, 'unused');
  await seedSampleData(ownerDb, other, 'unused');
});
afterAll(async () => {
  await Promise.all([ownerDb.$disconnect(), appDb.$disconnect(), workerDb.$disconnect()]);
});

const hash = (token: string) => createHash('sha256').update(token).digest('hex');
type Org = Parameters<typeof sampleOrgId>[1];
const as = <T>(org: Org, fn: Parameters<typeof withOrganizationTx<T>>[2], tenant = t) =>
  withOrganizationTx(appDb, organizationScope(tenantScope(tenant), sampleOrgId(tenant, org)), fn);

/**
 * Inserts as the owner (no policies), for the function and CHECK tests. Expiry is set from the
 * DATABASE clock, the one the functions compare against, so host/container clock skew cannot flip it.
 */
async function seedInvitation(over: Record<string, unknown> = {}) {
  const token = randomUUID();
  const row = {
    id: randomUUID(),
    email: `p.${randomUUID().slice(0, 8)}@x.test`,
    org: sampleOrgId(t, 'investor-a'),
    kind: 'INVESTOR',
    role: 'investor',
    expiresInSeconds: 3600,
    ...over,
  } as { id: string; email: string; org: string; kind: string; role: string; expiresInSeconds: number };
  await ownerDb.$executeRaw`
    INSERT INTO invitations (id, tenant_id, email, display_name, organization_id, organization_kind, role,
                             token_hash, expires_at, invited_by_user_id)
    VALUES (${row.id}::uuid, ${t}::uuid, ${row.email}, 'Invitee', ${row.org}::uuid, ${row.kind}, ${row.role},
            ${hash(token)}, now() + make_interval(secs => ${row.expiresInSeconds}), ${sampleUserId(t, 'prudent-admin')}::uuid)`;
  return { ...row, token };
}
const insertAs = (org: Org, role = 'investor') =>
  as(
    org,
    (tx) => tx.$executeRaw`
    INSERT INTO invitations (id, tenant_id, email, display_name, organization_id, organization_kind, role,
                             token_hash, expires_at, invited_by_user_id)
    VALUES (${randomUUID()}::uuid, ${t}::uuid, ${`w.${randomUUID().slice(0, 8)}@x.test`}, 'W',
            ${sampleOrgId(t, 'investor-a')}::uuid, 'INVESTOR', ${role}, ${hash(randomUUID())},
            now() + interval '1 hour', ${sampleUserId(t, 'prudent-admin')}::uuid)`,
  );

describe('who may write invitations (RLS)', () => {
  it('lets a Prudent context create one, and refuses an investor or investee context', async () => {
    await expect(insertAs('prudent')).resolves.toBe(1);
    await expect(insertAs('investor-a')).rejects.toThrow(/row-level security/);
    await expect(insertAs('alpha')).rejects.toThrow(/row-level security/);
  });

  it('keeps invitations inside their tenant', async () => {
    const inv = await seedInvitation();
    const seen = await as(
      'prudent',
      (tx) => tx.$queryRaw<{ id: string }[]>`SELECT id::text FROM invitations`,
      other,
    );
    expect(seen.map((r) => r.id)).not.toContain(inv.id);
    const updated = await as(
      'investor-a',
      (tx) => tx.$executeRaw`UPDATE invitations SET display_name = 'x' WHERE id = ${inv.id}::uuid`,
    );
    expect(updated).toBe(0); // an investor context can read but not change it
  });
});

describe('what an invitation row may contain (CHECKs)', () => {
  it('refuses a role that does not fit the organization kind', async () => {
    await expect(seedInvitation({ role: 'prudent_admin' })).rejects.toThrow(/invitations_role_fits_kind/);
  });

  it('refuses a status without its who and when', async () => {
    const inv = await seedInvitation();
    await expect(
      ownerDb.$executeRaw`UPDATE invitations SET status = 'revoked' WHERE id = ${inv.id}::uuid`,
    ).rejects.toThrow(/invitations_status_recorded/);
  });

  it('allows one pending invitation per email in a tenant', async () => {
    const inv = await seedInvitation();
    await expect(seedInvitation({ email: inv.email })).rejects.toThrow(/invitations_one_pending_per_email/);
  });
});

describe('preview and accept (the only way in)', () => {
  const accept = (token: string, email: string) =>
    withTenantTx(
      appDb,
      tenantScope(t),
      (tx) =>
        tx.$queryRaw<{ user_id: string; membership_id: string }[]>`
        SELECT user_id::text, membership_id::text FROM prudent_accept_invitation(${hash(token)}, ${randomUUID()}::uuid, ${email})`,
    );

  it('previews and accepts a pending invitation once, creating the user and membership', async () => {
    const inv = await seedInvitation();
    const preview = await appDb.$queryRaw<
      { email: string }[]
    >`SELECT email FROM prudent_invitation_preview(${hash(inv.token)})`;
    expect(preview).toEqual([{ email: inv.email }]);
    const [first] = await accept(inv.token, inv.email);
    expect(first).toBeDefined();
    const [m] = await ownerDb.$queryRaw<{ role: string; organization_id: string; status: string }[]>`
      SELECT role, organization_id::text, status FROM organization_memberships WHERE id = ${first!.membership_id}::uuid`;
    expect(m).toEqual({ role: 'investor', organization_id: inv.org, status: 'active' });
    expect(await accept(inv.token, inv.email)).toEqual([]);
    expect(await appDb.$queryRaw`SELECT 1 FROM prudent_invitation_preview(${hash(inv.token)})`).toEqual([]);
  });

  it('refuses an expired invitation, a different email, and an unknown token', async () => {
    const expired = await seedInvitation({ expiresInSeconds: -1 });
    expect(await accept(expired.token, expired.email)).toEqual([]);
    const pending = await seedInvitation();
    expect(await accept(pending.token, 'someone.else@x.test')).toEqual([]);
    expect(await accept(randomUUID(), pending.email)).toEqual([]);
    const [still] = await ownerDb.$queryRaw<
      { status: string }[]
    >`SELECT status FROM invitations WHERE id = ${pending.id}::uuid`;
    expect(still!.status).toBe('pending');
  });

  it('refuses an invitation to a suspended organization', async () => {
    const inv = await seedInvitation({ org: sampleOrgId(t, 'investor-b') });
    await ownerDb.$executeRaw`UPDATE organizations SET status = 'suspended' WHERE id = ${inv.org}::uuid`;
    try {
      expect(await accept(inv.token, inv.email)).toEqual([]);
    } finally {
      await ownerDb.$executeRaw`UPDATE organizations SET status = 'active' WHERE id = ${inv.org}::uuid`;
    }
  });
});

describe('login tables', () => {
  it("are out of the worker role's reach", async () => {
    for (const table of ['auth_user', 'auth_session', 'auth_account', 'auth_verification', 'invitations'])
      await expect(workerDb.$queryRawUnsafe(`SELECT 1 FROM ${table} LIMIT 1`)).rejects.toThrow(
        /permission denied/,
      );
  });
});
