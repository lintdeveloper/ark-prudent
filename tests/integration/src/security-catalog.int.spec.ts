import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { seedSampleData, tenantScope, withTenantTx } from '@ark-prudent/database';
import { app, newTenant, owner, worker } from './clients';

/**
 * The database's security posture, read from the catalog so it holds for tables, policies and
 * functions added later (S1/session-20). Each rule names what it protects; an exception must be
 * listed here with its reason, so a new one is a reviewed decision and never an accident.
 */
const ownerDb = owner();
const appDb = app(2);
const workerDb = worker();
afterAll(async () => {
  await Promise.all([ownerDb.$disconnect(), appDb.$disconnect(), workerDb.$disconnect()]);
});

/** Tables without row-level security, each for a stated reason. */
const NO_RLS: Record<string, string> = {
  // Read before any tenant is known (sign-in by email, session by token, reset by token), so RLS by
  // tenant cannot apply. Isolated by ROLE instead (ADR-036): only prudent_auth, Better Auth's own
  // connection, has any privilege on them; 'the authentication tables' below proves it.
  auth_user: 'sign-in looks up by email before a tenant is known; prudent_auth only',
  auth_account: 'password hash per user, read at sign-in; prudent_auth only',
  auth_session: 'session lookup by token, before a tenant is known; prudent_auth only',
  auth_verification: 'reset tokens, looked up by hash before a tenant is known; prudent_auth only',
  rate_limit_buckets: 'keyed by hashed caller and route; no tenant data',
  price_series: 'public market data shared by every tenant',
  price_observations: 'public market data shared by every tenant',
  inbox_receipts: 'worker-only deduplication of relayed event ids; no tenant data',
};

type Policy = {
  table: string;
  name: string;
  cmd: string;
  roles: string[];
  qual: string | null;
  check: string | null;
};
let tenantTables: string[];
let rlsTables: string[];
let policies: Policy[];
/** Tenant tables the API role may SELECT at all (it may only INSERT into the outbox). */
let readable: string[];

beforeAll(async () => {
  tenantTables = (
    await ownerDb.$queryRaw<{ t: string }[]>`
      SELECT table_name::text AS t FROM information_schema.columns
       WHERE table_schema = 'public' AND column_name = 'tenant_id' ORDER BY 1`
  ).map((r) => r.t);
  rlsTables = (
    await ownerDb.$queryRaw<{ t: string }[]>`
      SELECT relname::text AS t FROM pg_class
       WHERE relnamespace = 'public'::regnamespace AND relkind IN ('r', 'p') AND relrowsecurity ORDER BY 1`
  ).map((r) => r.t);
  policies = await ownerDb.$queryRaw<Policy[]>`
    SELECT tablename::text AS "table", policyname::text AS name, cmd::text AS cmd, roles::text[] AS roles,
           qual::text AS qual, with_check::text AS "check"
      FROM pg_policies WHERE schemaname = 'public'`;
  readable = (
    await ownerDb.$queryRaw<{ t: string }[]>`
      SELECT c.relname::text AS t FROM pg_class c
       WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'p') AND c.relrowsecurity
         AND has_table_privilege('prudent_app', c.oid, 'SELECT')`
  )
    .map((r) => r.t)
    .filter((t) => tenantTables.includes(t));
});

describe('row-level security coverage', () => {
  it('every table has row-level security, or a stated reason in NO_RLS', async () => {
    const all = (
      await ownerDb.$queryRaw<{ t: string }[]>`
        SELECT relname::text AS t FROM pg_class
         WHERE relnamespace = 'public'::regnamespace AND relkind IN ('r', 'p') AND relname NOT LIKE '\\_prisma%'`
    ).map((r) => r.t);
    expect(all.filter((t) => !rlsTables.includes(t) && !(t in NO_RLS))).toEqual([]);
    // An exception for a table that has since gained RLS is stale: remove it.
    expect(Object.keys(NO_RLS).filter((t) => rlsTables.includes(t))).toEqual([]);
  });

  it('every policy for the API role on a tenant table is keyed on the current tenant, for reads and writes', () => {
    const loose = policies
      .filter((p) => p.roles.includes('prudent_app') && tenantTables.includes(p.table))
      .flatMap((p) => {
        const key = 'tenant_id = prudent_current_tenant()';
        const out: string[] = [];
        if (p.cmd !== 'INSERT' && !p.qual?.includes(key)) out.push(`${p.table}.${p.name} USING`);
        if (['INSERT', 'UPDATE', 'ALL'].includes(p.cmd) && !(p.check ?? p.qual)?.includes(key))
          out.push(`${p.table}.${p.name} WITH CHECK`);
        return out;
      });
    expect(loose).toEqual([]);
  });

  it('no policy is granted to PUBLIC, and only the outbox relay spans tenants', () => {
    expect(policies.filter((p) => p.roles.includes('public')).map((p) => `${p.table}.${p.name}`)).toEqual([]);
    const spanning = policies.filter((p) => p.qual === 'true' || p.check === 'true');
    expect(spanning.map((p) => `${p.table}.${p.name}:${p.roles.join(',')}`)).toEqual([
      'outbox_events.worker_relay:prudent_worker',
    ]);
  });
});

describe('row-level security behaviour, on every tenant table', () => {
  let a: string;
  beforeAll(async () => {
    a = await newTenant(ownerDb, 'catalog-a');
    await seedSampleData(ownerDb, a, 'unused');
    const b = await newTenant(ownerDb, 'catalog-b');
    await seedSampleData(ownerDb, b, 'unused');
  });

  it("a tenant's transaction sees none of another tenant's rows, in any table", async () => {
    const leaks: string[] = [];
    let foreignTables = 0;
    for (const t of readable) {
      const [row] = await ownerDb.$queryRawUnsafe<{ n: bigint }[]>(
        `SELECT count(*) AS n FROM ${t} WHERE tenant_id <> $1::uuid`,
        a,
      );
      if (row!.n > 0n) foreignTables += 1;
      const seen = await withTenantTx(appDb, tenantScope(a), (tx) =>
        tx.$queryRawUnsafe<{ n: bigint }[]>(`SELECT count(*) AS n FROM ${t} WHERE tenant_id <> $1::uuid`, a),
      );
      if (seen[0]!.n > 0n) leaks.push(`${t}: ${seen[0]!.n}`);
    }
    expect(leaks).toEqual([]);
    // Not vacuous: the other tenant has rows in these tables, and they were hidden.
    expect(foreignTables).toBeGreaterThanOrEqual(10);
    expect(readable.length).toBeGreaterThanOrEqual(18);
  });

  it('outside a tenant transaction the API role sees no row of any tenant table (fail closed)', async () => {
    const seen: string[] = [];
    for (const t of readable) {
      const [row] = await appDb.$queryRawUnsafe<{ n: bigint }[]>(`SELECT count(*) AS n FROM ${t}`);
      if (row!.n > 0n) seen.push(`${t}: ${row!.n}`);
    }
    expect(seen).toEqual([]);
  });
});

describe('roles and privileges', () => {
  it('runtime roles are not superusers, cannot bypass RLS, create roles or databases', async () => {
    const roles = await ownerDb.$queryRaw<{ r: string; bad: boolean }[]>`
      SELECT rolname::text AS r, (rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb) AS bad
        FROM pg_roles WHERE rolname IN ('prudent_app', 'prudent_worker', 'prudent_auth')`;
    expect(roles).toHaveLength(3);
    expect(roles.filter((r) => r.bad)).toEqual([]);
  });

  it('runtime roles cannot delete or truncate business data, or create objects in the schema', async () => {
    // DELETE exists only where rows are meant to disappear: the API's own rate-limit counters, and
    // Better Auth's sessions and tokens (sign-out, expiry, a used reset link).
    const DELETE_ALLOWED: Record<string, Set<string>> = {
      prudent_app: new Set(['rate_limit_buckets']),
      prudent_auth: new Set(['auth_user', 'auth_account', 'auth_session', 'auth_verification']),
    };
    const grants = await ownerDb.$queryRaw<{ who: string; t: string; p: string }[]>`
      SELECT grantee::text AS who, table_name::text AS t, privilege_type::text AS p
        FROM information_schema.role_table_grants
       WHERE grantee IN ('prudent_app', 'prudent_worker', 'prudent_auth', 'PUBLIC') AND table_schema = 'public'
         AND privilege_type IN ('DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER')`;
    expect(grants.filter((g) => !(g.p === 'DELETE' && DELETE_ALLOWED[g.who]?.has(g.t)))).toEqual([]);
    const [create] = await ownerDb.$queryRaw<{ app: boolean; worker: boolean; auth: boolean }[]>`
      SELECT has_schema_privilege('prudent_app', 'public', 'CREATE') AS app,
             has_schema_privilege('prudent_worker', 'public', 'CREATE') AS worker,
             has_schema_privilege('prudent_auth', 'public', 'CREATE') AS auth`;
    expect(create).toEqual({ app: false, worker: false, auth: false });
  });

  it('the authentication tables: prudent_auth alone holds any privilege, and holds nothing else (S1/session-21)', async () => {
    const grants = await ownerDb.$queryRaw<{ who: string; t: string; p: string }[]>`
      SELECT grantee::text AS who, table_name::text AS t, privilege_type::text AS p
        FROM information_schema.role_table_grants
       WHERE table_schema = 'public'
         AND grantee IN ('prudent_app', 'prudent_worker', 'prudent_auth', 'PUBLIC')
         AND (table_name::text LIKE 'auth\_%' OR grantee = 'prudent_auth')
       ORDER BY 1, 2, 3`;
    const AUTH = ['auth_account', 'auth_session', 'auth_user', 'auth_verification'];
    expect(grants).toEqual(
      AUTH.flatMap((t) =>
        ['DELETE', 'INSERT', 'SELECT', 'UPDATE'].map((p) => ({ who: 'prudent_auth', t, p })),
      ),
    );
    // Column grants would bypass the table-level check above.
    const columns = await ownerDb.$queryRaw<{ who: string; t: string }[]>`
      SELECT grantee::text AS who, table_name::text AS t FROM information_schema.column_privileges
       WHERE table_schema = 'public' AND table_name::text LIKE 'auth\_%'
         AND grantee IN ('prudent_app', 'prudent_worker', 'PUBLIC')`;
    expect(columns).toEqual([]);
  });

  it('the worker reads no tenant data beyond the outbox it relays', async () => {
    await expect(workerDb.$queryRaw`SELECT count(*) FROM audit_events`).rejects.toThrow(/permission denied/);
    await expect(workerDb.$queryRaw`SELECT count(*) FROM transactions`).rejects.toThrow(/permission denied/);
    await expect(workerDb.$queryRaw`SELECT count(*) FROM auth_account`).rejects.toThrow(/permission denied/);
  });
});

describe('SECURITY DEFINER functions', () => {
  it('each pins search_path with pg_temp LAST, so a caller cannot shadow a table it reads', async () => {
    const fns = await ownerDb.$queryRaw<{ name: string; config: string[] | null }[]>`
      SELECT proname::text AS name, proconfig AS config FROM pg_proc
       WHERE pronamespace = 'public'::regnamespace AND prosecdef`;
    expect(fns.length).toBeGreaterThan(3);
    const unsafe = fns.filter(({ config }) => {
      const path = (config ?? []).find((c) => c.startsWith('search_path='));
      return !path || !/,\s*pg_temp"?$/.test(path.replace(/"/g, ''));
    });
    expect(unsafe.map((f) => `${f.name}: ${f.config?.join(';') ?? 'no search_path'}`)).toEqual([]);
  });

  it('a temporary table cannot stand in for one a definer function reads', async () => {
    const forged = '00000000-0000-0000-0000-00000000beef';
    const ids = await appDb.$transaction(async (tx) => {
      await tx.$executeRawUnsafe('CREATE TEMP TABLE tenants (id uuid) ON COMMIT DROP');
      await tx.$executeRawUnsafe(`INSERT INTO tenants VALUES ('${forged}')`);
      return tx.$queryRaw<{ id: string }[]>`SELECT prudent_tenant_ids()::text AS id`;
    });
    expect(ids.map((r) => r.id)).not.toContain(forged);
    expect(ids.length).toBeGreaterThan(1);
  });

  it('each is executable by exactly the runtime roles listed here, and a new one must be listed (S1/session-21)', async () => {
    // A SECURITY DEFINER function runs with its owner's rights, so WHO may call it IS the privilege.
    const EXECUTE: Record<string, string[]> = {
      prudent_accept_invitation: ['prudent_app'],
      prudent_alert_email_subscribers: ['prudent_app'], // ADR-041: candidates only; the API asks RLS who may read
      prudent_audit_heads_to_seal: ['prudent_worker'], // ADR-039
      prudent_create_invited_login: ['prudent_app'],
      prudent_current_org_type: ['prudent_app'],
      prudent_guard_same_tenant: [], // a trigger function
      prudent_invitation_preview: ['prudent_app'],
      prudent_login_eligible: ['prudent_auth'],
      prudent_login_exists_in_tenant: ['prudent_app'],
      prudent_revoke_organization_sessions: ['prudent_app'],
      prudent_record_audit_seal: ['prudent_worker'], // ADR-039: refuses a seal that is not a stored record's
      prudent_revoke_user_sessions: ['prudent_app'],
      prudent_sweep_rate_limit_buckets: ['prudent_worker'],
      prudent_tenant_ids: ['prudent_app'],
    };
    const rows = await ownerDb.$queryRaw<{ name: string; roles: string[] }[]>`
      SELECT p.proname::text AS name,
             ARRAY(SELECT r.rolname::text FROM pg_roles r
                    WHERE r.rolname IN ('prudent_app', 'prudent_worker', 'prudent_auth')
                      AND has_function_privilege(r.oid, p.oid, 'EXECUTE') ORDER BY 1) AS roles
        FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.prosecdef ORDER BY 1`;
    expect(Object.fromEntries(rows.map((r) => [r.name, r.roles]))).toEqual(EXECUTE);
  });

  it('none is executable by PUBLIC', async () => {
    const open = await ownerDb.$queryRaw<{ name: string }[]>`
      SELECT p.proname::text AS name FROM pg_proc p
       WHERE p.pronamespace = 'public'::regnamespace AND p.prosecdef
         AND has_function_privilege('public', p.oid, 'EXECUTE')`;
    expect(open).toEqual([]);
  });
});
