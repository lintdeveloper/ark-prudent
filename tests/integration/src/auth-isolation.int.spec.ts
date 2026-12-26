import { createHash, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  type DatabaseClient,
  appendAuditEvent,
  organizationScope,
  sampleAuthUserId,
  sampleOrgId,
  sampleUserEmail,
  sampleUserId,
  seedSampleData,
  tenantScope,
  withOrganizationTx,
  withTenantTx,
} from '@ark-prudent/database';
import { app, authRole, newTenant, owner, worker } from './clients';

/**
 * S1/session-21, Workstreams A, B, C and F, at the database: run as the real runtime roles, so what
 * passes here is what the grants, policies and SECURITY DEFINER functions allow.
 */
const ownerDb = owner();
const appDb = app(4);
const workerDb = worker();
const authDb = authRole();
const AUTH_TABLES = ['auth_user', 'auth_account', 'auth_session', 'auth_verification'] as const;
const ARGON =
  '$argon2id$v=19$m=19456,t=2,p=1$c2FsdHNhbHRzYWx0c2FsdA$aGFzaGhhc2hoYXNoaGFzaGhhc2hoYXNoaGFzaGhhc2g';

let t: string;
let other: string;

beforeAll(async () => {
  t = await newTenant(ownerDb, 'iso');
  other = await newTenant(ownerDb, 'iso-other');
  await seedSampleData(ownerDb, t, 'unused', { passwordHash: ARGON });
  await seedSampleData(ownerDb, other, 'unused', { passwordHash: ARGON });
});
afterAll(async () => {
  await Promise.all([
    ownerDb.$disconnect(),
    appDb.$disconnect(),
    workerDb.$disconnect(),
    authDb.$disconnect(),
  ]);
});

type Org = Parameters<typeof sampleOrgId>[1];
const as = <T>(org: Org, fn: Parameters<typeof withOrganizationTx<T>>[2], tenant = t) =>
  withOrganizationTx(appDb, organizationScope(tenantScope(tenant), sampleOrgId(tenant, org)), fn);
const hash = (token: string) => createHash('sha256').update(token).digest('hex');

async function session(tenant: string, user: string): Promise<string> {
  const token = randomUUID();
  await ownerDb.$executeRaw`
    INSERT INTO auth_session (id, user_id, token, expires_at)
    VALUES (gen_random_uuid(), ${sampleAuthUserId(tenant, user)}::uuid, ${token}, now() + interval '30 minutes')`;
  return token;
}
const sessionAlive = async (token: string) =>
  (await ownerDb.$queryRaw<unknown[]>`SELECT 1 FROM auth_session WHERE token = ${token}`).length === 1;

describe('A: the authentication tables belong to prudent_auth alone', () => {
  it.each(AUTH_TABLES)(
    'prudent_app cannot read or write %s, in or out of a tenant transaction',
    async (table) => {
      await expect(appDb.$queryRawUnsafe(`SELECT 1 FROM ${table} LIMIT 1`)).rejects.toThrow(
        /permission denied/,
      );
      await expect(
        as('prudent', (tx) => tx.$queryRawUnsafe(`SELECT 1 FROM ${table} LIMIT 1`)),
      ).rejects.toThrow(/permission denied/);
      await expect(appDb.$executeRawUnsafe(`DELETE FROM ${table}`)).rejects.toThrow(/permission denied/);
      await expect(appDb.$executeRawUnsafe(`UPDATE ${table} SET id = id`)).rejects.toThrow(
        /permission denied/,
      );
    },
  );

  it('prudent_app cannot read a password hash by any join', async () => {
    await expect(
      as(
        'prudent',
        (tx) =>
          tx.$queryRaw`SELECT a.password FROM users u JOIN auth_account a ON a.user_id::text = u.external_id`,
      ),
    ).rejects.toThrow(/permission denied/);
  });

  it.each(AUTH_TABLES)('prudent_worker cannot read %s', async (table) => {
    await expect(workerDb.$queryRawUnsafe(`SELECT 1 FROM ${table} LIMIT 1`)).rejects.toThrow(
      /permission denied/,
    );
  });

  it('prudent_auth reads the auth tables and nothing of the business', async () => {
    const rows = await authDb.$queryRaw<{ n: bigint }[]>`SELECT count(*) AS n FROM auth_user`;
    expect(Number(rows[0]?.n)).toBeGreaterThan(0);
    for (const table of [
      'users',
      'organizations',
      'organization_memberships',
      'transactions',
      'audit_events',
      'invitations',
      'tenants',
    ])
      await expect(authDb.$queryRawUnsafe(`SELECT 1 FROM ${table} LIMIT 1`)).rejects.toThrow(
        /permission denied/,
      );
  });

  it('each definer function is executable only by the role that needs it', async () => {
    const uuid = randomUUID();
    await expect(appDb.$queryRaw`SELECT prudent_login_eligible(${uuid}::uuid)`).rejects.toThrow(
      /permission denied/,
    );
    await expect(workerDb.$queryRaw`SELECT prudent_login_eligible(${uuid}::uuid)`).rejects.toThrow(
      /permission denied/,
    );
    for (const sql of [
      `SELECT prudent_revoke_user_sessions('${uuid}'::uuid)`,
      `SELECT prudent_revoke_organization_sessions('${uuid}'::uuid)`,
      `SELECT prudent_login_exists_in_tenant('a@x.test')`,
      `SELECT prudent_create_invited_login('${'0'.repeat(64)}', '${uuid}'::uuid, 'x')`,
      `SELECT prudent_sweep_rate_limit_buckets(1)`,
    ])
      await expect(authDb.$queryRawUnsafe(sql), sql).rejects.toThrow(/permission denied/);
    await expect(appDb.$queryRaw`SELECT prudent_sweep_rate_limit_buckets(1)`).rejects.toThrow(
      /permission denied/,
    );
  });
});

describe('A: prudent_login_exists_in_tenant (invitations)', () => {
  const exists = (email: string, org: Org = 'prudent') =>
    as(org, async (tx) => {
      const [row] = await tx.$queryRaw<
        { ok: boolean }[]
      >`SELECT prudent_login_exists_in_tenant(${email}) AS ok`;
      return row!.ok;
    });

  it("answers for the caller's tenant only, never about a login elsewhere", async () => {
    expect(await exists(sampleUserEmail(t, 'investor-a'))).toBe(true);
    expect(await exists(sampleUserEmail(t, 'investor-a').toUpperCase())).toBe(true);
    expect(await exists(sampleUserEmail(other, 'investor-a'))).toBe(false);
    expect(await exists(`nobody.${randomUUID()}@x.test`)).toBe(false);
  });

  it('refuses a party organization and a missing organization scope', async () => {
    await expect(exists(sampleUserEmail(t, 'investor-a'), 'investor-a')).rejects.toThrow(
      /Prudent organization scope/,
    );
    await expect(
      withTenantTx(
        appDb,
        tenantScope(t),
        (tx) => tx.$queryRaw`SELECT prudent_login_exists_in_tenant('a@x.test')`,
      ),
    ).rejects.toThrow(/Prudent organization scope/);
  });
});

describe('A: prudent_create_invited_login (accepting an invitation)', () => {
  async function seedInvitation() {
    const token = randomUUID();
    const email = `invitee.${randomUUID().slice(0, 8)}@x.test`;
    await ownerDb.$executeRaw`
      INSERT INTO invitations (id, tenant_id, email, display_name, organization_id, organization_type, role,
                               token_hash, expires_at, invited_by_user_id)
      VALUES (gen_random_uuid(), ${t}::uuid, ${email}, 'Invitee', ${sampleOrgId(t, 'investor-a')}::uuid, 'investor',
              'investor', ${hash(token)}, now() + interval '1 hour', ${sampleUserId(t, 'prudent-admin')}::uuid)`;
    return { token, email };
  }
  const acceptAndCreate = (token: string, email: string, login: string, passwordHash = ARGON) =>
    withTenantTx(appDb, tenantScope(t), async (tx) => {
      await tx.$queryRaw`SELECT * FROM prudent_accept_invitation(${hash(token)}, ${login}::uuid, ${email})`;
      const [row] = await tx.$queryRaw<{ outcome: string }[]>`
        SELECT prudent_create_invited_login(${hash(token)}, ${login}::uuid, ${passwordHash}) AS outcome`;
      return row!.outcome;
    });

  it('creates the login with the name and email from the invitation, in the same transaction', async () => {
    const inv = await seedInvitation();
    const login = randomUUID();
    expect(await acceptAndCreate(inv.token, inv.email, login)).toBe('created');
    const [row] = await ownerDb.$queryRaw<
      { email: string; name: string; tenant_id: string; password: string }[]
    >`
      SELECT u.email, u.name, u.tenant_id::text, a.password
        FROM auth_user u JOIN auth_account a ON a.user_id = u.id WHERE u.id = ${login}::uuid`;
    expect(row).toEqual({ email: inv.email, name: 'Invitee', tenant_id: t, password: ARGON });
  });

  it('refuses outside the accepting transaction: a later call, another login id, no tenant', async () => {
    const inv = await seedInvitation();
    const login = randomUUID();
    expect(await acceptAndCreate(inv.token, inv.email, login)).toBe('created');
    // Accepted in an earlier transaction: accepted_at is no longer now().
    const again = await withTenantTx(appDb, tenantScope(t), async (tx) => {
      const [row] = await tx.$queryRaw<{ outcome: string }[]>`
        SELECT prudent_create_invited_login(${hash(inv.token)}, ${randomUUID()}::uuid, ${ARGON}) AS outcome`;
      return row!.outcome;
    });
    expect(again).toBe('unavailable');
    await expect(
      appDb.$queryRaw`SELECT prudent_create_invited_login(${hash(inv.token)}, ${login}::uuid, ${ARGON})`,
    ).rejects.toThrow(/tenant scope required/);
  });

  it('refuses a token hash or password hash that is not well formed', async () => {
    const inv = await seedInvitation();
    await expect(acceptAndCreate(inv.token, inv.email, randomUUID(), 'plain-text-password')).rejects.toThrow(
      /invalid input/,
    );
    await expect(
      withTenantTx(
        appDb,
        tenantScope(t),
        (tx) =>
          tx.$queryRaw`SELECT prudent_create_invited_login('not-a-hash', ${randomUUID()}::uuid, ${ARGON})`,
      ),
    ).rejects.toThrow(/invalid input/);
  });

  it("answers 'exists' when the email already has a login, leaving that login untouched", async () => {
    const inv = await seedInvitation();
    await ownerDb.$executeRaw`
      INSERT INTO auth_user (id, tenant_id, name, email) VALUES (gen_random_uuid(), ${other}::uuid, 'Elsewhere', ${inv.email})`;
    expect(await acceptAndCreate(inv.token, inv.email, randomUUID())).toBe('exists');
    const rows = await ownerDb.$queryRaw<
      { name: string }[]
    >`SELECT name FROM auth_user WHERE email = ${inv.email}`;
    expect(rows).toEqual([{ name: 'Elsewhere' }]);
  });
});

describe('A + C: revoking sessions and reset links when access is withdrawn', () => {
  it("ends one person's sessions and links, only in the caller's tenant, for Prudent staff only", async () => {
    const tenant = await newTenant(ownerDb, 'iso-revoke');
    await seedSampleData(ownerDb, tenant, 'unused', { passwordHash: ARGON });
    const mine = await session(tenant, 'investor-a');
    const colleague = await session(tenant, 'investor-b');
    const elsewhere = await session(other, 'investor-a');
    await ownerDb.$executeRaw`
      INSERT INTO auth_verification (id, identifier, value, expires_at)
      VALUES (gen_random_uuid(), ${randomUUID()}, ${sampleAuthUserId(tenant, 'investor-a')}, now() + interval '1 hour')`;

    const revoke = (org: Org, userId: string) =>
      withOrganizationTx(
        appDb,
        organizationScope(tenantScope(tenant), sampleOrgId(tenant, org)),
        async (tx) => {
          const [row] = await tx.$queryRaw<
            { n: number }[]
          >`SELECT prudent_revoke_user_sessions(${userId}::uuid) AS n`;
          return row!.n;
        },
      );
    await expect(revoke('investor-a', sampleUserId(tenant, 'investor-a'))).rejects.toThrow(
      /Prudent organization scope/,
    );
    // Another tenant's person, named by id from here: nothing happens to them.
    expect(await revoke('prudent', sampleUserId(other, 'investor-a'))).toBe(0);
    expect(await sessionAlive(elsewhere)).toBe(true);

    expect(await revoke('prudent', sampleUserId(tenant, 'investor-a'))).toBe(1);
    expect(await sessionAlive(mine)).toBe(false);
    expect(await sessionAlive(colleague)).toBe(true);
    const links = await ownerDb.$queryRaw<unknown[]>`
      SELECT 1 FROM auth_verification WHERE value = ${sampleAuthUserId(tenant, 'investor-a')}`;
    expect(links).toEqual([]);
  });

  it("ends every member's sessions when their organization is withdrawn, and no one else's", async () => {
    const tenant = await newTenant(ownerDb, 'iso-org');
    await seedSampleData(ownerDb, tenant, 'unused', { passwordHash: ARGON });
    const member = await session(tenant, 'alpha-user');
    const outsider = await session(tenant, 'horizon-user');
    const n = await withOrganizationTx(
      appDb,
      organizationScope(tenantScope(tenant), sampleOrgId(tenant, 'prudent')),
      async (tx) => {
        const [row] = await tx.$queryRaw<{ n: number }[]>`
          SELECT prudent_revoke_organization_sessions(${sampleOrgId(tenant, 'alpha')}::uuid) AS n`;
        return row!.n;
      },
    );
    expect(n).toBe(1);
    expect(await sessionAlive(member)).toBe(false);
    expect(await sessionAlive(outsider)).toBe(true);
  });
});

describe('C: prudent_login_eligible, across every state a person can be in', () => {
  const eligible = async (tenant: string, user: string) => {
    const [row] = await authDb.$queryRaw<{ ok: boolean }[]>`
      SELECT prudent_login_eligible(${sampleAuthUserId(tenant, user)}::uuid) AS ok`;
    return row!.ok;
  };
  const admin = (tenant: string) => sampleUserId(tenant, 'prudent-admin');

  it.each([
    ['active', null, true],
    [
      'person suspended',
      (x: string) =>
        ownerDb.$executeRaw`UPDATE users SET status = 'suspended' WHERE id = ${sampleUserId(x, 'investor-a')}::uuid`,
      false,
    ],
    [
      'membership suspended',
      (x: string) => ownerDb.$executeRaw`
        UPDATE organization_memberships SET status = 'suspended', status_changed_at = now(),
               status_changed_by_user_id = ${admin(x)}::uuid, status_reason = 'test'
         WHERE user_id = ${sampleUserId(x, 'investor-a')}::uuid`,
      false,
    ],
    [
      'membership ended',
      (x: string) => ownerDb.$executeRaw`
        UPDATE organization_memberships SET status = 'ended', effective_to = now(), status_changed_at = now(),
               status_changed_by_user_id = ${admin(x)}::uuid, status_reason = 'test'
         WHERE user_id = ${sampleUserId(x, 'investor-a')}::uuid`,
      false,
    ],
    [
      'organization suspended',
      (x: string) =>
        ownerDb.$executeRaw`UPDATE organizations SET status = 'suspended' WHERE id = ${sampleOrgId(x, 'investor-a')}::uuid`,
      false,
    ],
  ] as const)('eligibility when %s', async (_label, change, expected) => {
    const tenant = await newTenant(ownerDb, 'iso-elig');
    await seedSampleData(ownerDb, tenant, 'unused', { passwordHash: ARGON });
    if (change) await change(tenant);
    expect(await eligible(tenant, 'investor-a')).toBe(expected);
    // A colleague in another organization is unaffected.
    expect(await eligible(tenant, 'alpha-user')).toBe(true);
  });

  /**
   * A person in an organization of their own, so it can be archived (an organization owing principal
   * cannot be) and a membership can START in the future (a start never changes after insert, and a
   * window closes only by ending, which the "membership ended" case covers).
   */
  async function freshPerson(tenant: string, startsIn = '-1 day') {
    const org = randomUUID();
    const login = randomUUID();
    const person = randomUUID();
    const email = `fresh.${login.slice(0, 8)}@x.test`;
    await ownerDb.$executeRaw`INSERT INTO organizations (id, tenant_id, type, name) VALUES (${org}::uuid, ${tenant}::uuid, 'investee', ${`Fresh ${login.slice(0, 8)}`})`;
    await ownerDb.$executeRaw`INSERT INTO auth_user (id, tenant_id, name, email) VALUES (${login}::uuid, ${tenant}::uuid, 'Fresh', ${email})`;
    await ownerDb.$executeRaw`INSERT INTO users (id, tenant_id, external_id, display_name, email) VALUES (${person}::uuid, ${tenant}::uuid, ${login}, 'Fresh', ${email})`;
    await ownerDb.$executeRawUnsafe(
      `INSERT INTO organization_memberships (id, tenant_id, user_id, organization_id, organization_type, role, effective_from)
       VALUES (gen_random_uuid(), $1::uuid, $2::uuid, $3::uuid, 'investee', 'investee', now() + $4::interval)`,
      tenant,
      person,
      org,
      startsIn,
    );
    const ok = async () =>
      (await authDb.$queryRaw<{ ok: boolean }[]>`SELECT prudent_login_eligible(${login}::uuid) AS ok`)[0]!.ok;
    return { org, ok };
  }

  it('a membership that has not started yet → false; once it has → true', async () => {
    expect(await (await freshPerson(t, '1 day')).ok()).toBe(false);
    expect(await (await freshPerson(t)).ok()).toBe(true);
  });

  it('organization archived → false', async () => {
    const p = await freshPerson(t);
    expect(await p.ok()).toBe(true);
    await ownerDb.$executeRaw`UPDATE organizations SET status = 'archived' WHERE id = ${p.org}::uuid`;
    expect(await p.ok()).toBe(false);
  });

  it('is false for a login with no person behind it, and for no login at all', async () => {
    const orphan = randomUUID();
    await ownerDb.$executeRaw`
      INSERT INTO auth_user (id, tenant_id, name, email) VALUES (${orphan}::uuid, ${t}::uuid, 'Orphan', ${`orphan.${orphan}@x.test`})`;
    for (const id of [orphan, randomUUID()]) {
      const [row] = await authDb.$queryRaw<
        { ok: boolean }[]
      >`SELECT prudent_login_eligible(${id}::uuid) AS ok`;
      expect(row!.ok).toBe(false);
    }
  });
});

describe('B: a missing organization scope shows nothing that needs one', () => {
  const count = (db: DatabaseClient | Parameters<Parameters<typeof withTenantTx>[2]>[0], table: string) =>
    db.$queryRawUnsafe<{ n: bigint }[]>(`SELECT count(*) AS n FROM ${table}`).then((r) => Number(r[0]!.n));

  it('organizations and audit events: nothing with the tenant alone, the intended view with an organization', async () => {
    // Audit events of both kinds: one a party may see (about a transaction), one only Prudent may.
    const [firstTx] = await ownerDb.$queryRaw<{ id: string }[]>`
      SELECT id::text FROM transactions WHERE tenant_id = ${t}::uuid ORDER BY id LIMIT 1`;
    await as('prudent', async (tx) => {
      await appendAuditEvent(tx, tenantScope(t), {
        id: randomUUID(),
        eventType: 'transaction.amended',
        payload: { transactionId: firstTx!.id },
      });
      await appendAuditEvent(tx, tenantScope(t), {
        id: randomUUID(),
        eventType: 'organization.suspended',
        payload: { organizationId: sampleOrgId(t, 'meridian') },
      });
    });
    const tenantOnly = await withTenantTx(appDb, tenantScope(t), async (tx) => ({
      organizations: await count(tx, 'organizations'),
      audit: await count(tx, 'audit_events'),
    }));
    expect(tenantOnly).toEqual({ organizations: 1, audit: 0 }); // the Prudent organization is public within the tenant

    const prudent = await as('prudent', async (tx) => ({
      organizations: await count(tx, 'organizations'),
      audit: await count(tx, 'audit_events'),
    }));
    const [all] = await ownerDb.$queryRaw<
      { n: bigint }[]
    >`SELECT count(*) AS n FROM organizations WHERE tenant_id = ${t}::uuid`;
    expect(prudent.organizations).toBe(Number(all!.n));
    expect(prudent.audit).toBeGreaterThan(0);

    const party = await as('investor-b', async (tx) => ({
      ids: (await tx.$queryRaw<{ id: string }[]>`SELECT id::text FROM organizations`).map((r) => r.id).sort(),
      audit: await tx.$queryRaw<{ payload: { transactionId?: string } }[]>`SELECT payload FROM audit_events`,
    }));
    expect(party.ids).toContain(sampleOrgId(t, 'investor-b'));
    expect(party.ids).not.toContain(sampleOrgId(t, 'investor-a'));
    const visibleTx = await as('investor-b', async (tx) =>
      (await tx.$queryRaw<{ id: string }[]>`SELECT id::text FROM transactions`).map((r) => r.id),
    );
    for (const e of party.audit) expect(visibleTx).toContain(e.payload.transactionId);
  });

  it('no policy anywhere admits rows because prudent_current_org() IS NULL', async () => {
    const offenders = await ownerDb.$queryRaw<{ policy: string }[]>`
      SELECT c.relname || '.' || p.polname AS policy
        FROM pg_policy p JOIN pg_class c ON c.oid = p.polrelid
       WHERE coalesce(pg_get_expr(p.polqual, p.polrelid), '') || ' ' || coalesce(pg_get_expr(p.polwithcheck, p.polrelid), '')
             ~* 'prudent_current_org\\(\\)\\s+IS\\s+NULL'`;
    expect(offenders).toEqual([]);
  });
});

describe('F: prudent_sweep_rate_limit_buckets', () => {
  const prefix = `sweep-${randomUUID().slice(0, 8)}`;
  const seed = async (n: number, age: string, tag: string) => {
    for (let i = 0; i < n; i++)
      await ownerDb.$executeRawUnsafe(
        `INSERT INTO rate_limit_buckets (key, window_start, hits) VALUES ($1, now() - $2::interval, 1)`,
        `${prefix}:${tag}:${i}`,
        age,
      );
  };
  const left = async (tag: string) =>
    Number(
      (
        await ownerDb.$queryRawUnsafe<{ n: bigint }[]>(
          `SELECT count(*) AS n FROM rate_limit_buckets WHERE key LIKE $1`,
          `${prefix}:${tag}:%`,
        )
      )[0]!.n,
    );
  const sweep = async (limit: number) => {
    const [row] = await workerDb.$queryRaw<
      { n: number }[]
    >`SELECT prudent_sweep_rate_limit_buckets(${limit}::int) AS n`;
    return row!.n;
  };

  it('removes expired buckets a bounded batch at a time and never a live one', async () => {
    await seed(5, '25 hours', 'dead');
    await seed(3, '23 hours 59 minutes', 'live');
    // Other suites' expired rows may exist too; drain everything older than the retention.
    let removed = await sweep(2);
    expect(removed).toBeLessThanOrEqual(2);
    while (removed > 0) removed = await sweep(5000);
    expect(await left('dead')).toBe(0);
    expect(await left('live')).toBe(3);
  });

  it('chooses its batch once, in a materialized CTE, so the bound cannot depend on the plan', async () => {
    // 20270108110000 chose it in `key IN (SELECT … LIMIT n FOR UPDATE SKIP LOCKED)`. In one run the
    // planner re-scanned that subquery per outer row (LockRows skips rows the statement already
    // deleted, so each re-scan yields the next ones) and sweep(2) removed 5. The re-scanning plan
    // could not be forced on demand afterwards, so a behavioural test alone may pass on a broken
    // body. A WITH query is evaluated once per statement (PostgreSQL docs, "WITH Queries"); this pins
    // that shape (20270108120000).
    const [row] = await ownerDb.$queryRaw<{ def: string }[]>`
      SELECT pg_get_functiondef('prudent_sweep_rate_limit_buckets(integer)'::regprocedure) AS def`;
    const body = row!.def.replace(/\s+/g, ' ');
    expect(body).toMatch(
      /WITH batch AS MATERIALIZED \( SELECT key FROM rate_limit_buckets .* LIMIT p_limit FOR UPDATE SKIP LOCKED \)/,
    );
    expect(body).not.toMatch(/key IN \(SELECT/i);
  });

  it('skips a bucket another transaction holds, without waiting for it', async () => {
    await seed(1, '2 days', 'held');
    const key = `${prefix}:held:0`;
    let release!: () => void;
    const released = new Promise<void>((r) => (release = r));
    let locked!: () => void;
    const isLocked = new Promise<void>((r) => (locked = r));
    const holder = ownerDb.$transaction(
      async (tx) => {
        await tx.$queryRaw`SELECT 1 FROM rate_limit_buckets WHERE key = ${key} FOR UPDATE`;
        locked();
        await released;
      },
      { timeout: 20_000 },
    );
    await isLocked;
    const started = Date.now();
    while ((await sweep(5000)) > 0);
    expect(Date.now() - started).toBeLessThan(5_000);
    expect(await left('held')).toBe(1);
    release();
    await holder;
    while ((await sweep(5000)) > 0);
    expect(await left('held')).toBe(0);
  });

  it('does not delete a bucket refreshed after it expired (a hit restarts its window)', async () => {
    await seed(1, '2 days', 'refreshed');
    await ownerDb.$executeRawUnsafe(
      `UPDATE rate_limit_buckets SET window_start = now(), hits = 1 WHERE key = $1`,
      `${prefix}:refreshed:0`,
    );
    while ((await sweep(5000)) > 0);
    expect(await left('refreshed')).toBe(1);
  });

  it('refuses a batch size outside 1..5000', async () => {
    for (const bad of [0, -1, 5001]) await expect(sweep(bad)).rejects.toThrow(/between 1 and 5000/);
  });
});
