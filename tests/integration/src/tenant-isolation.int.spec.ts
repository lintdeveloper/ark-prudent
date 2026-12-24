import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { beginIdempotency, completeIdempotency, tenantScope, withTenantTx } from '@ark-prudent/database';
import { app, newTenant, owner } from './clients';

const ownerDb = owner();
const appDb = app(1); // ONE connection, so every transaction reuses the same pooled session.
let a: string;
let b: string;

beforeAll(async () => {
  a = await newTenant(ownerDb, 'tenant-a');
  b = await newTenant(ownerDb, 'tenant-b');
  await withTenantTx(appDb, tenantScope(a), async (tx) => {
    await beginIdempotency(tx, tenantScope(a), { key: 'key-a-00000001', requestHash: 'h1', leaseMs: 60_000 });
    await completeIdempotency(tx, tenantScope(a), {
      key: 'key-a-00000001',
      responseStatus: 201,
      responseBody: { ok: true },
    });
  });
});
afterAll(async () => {
  await Promise.all([ownerDb.$disconnect(), appDb.$disconnect()]);
});

const countIdempotency = (tenant: string) =>
  withTenantTx(appDb, tenantScope(tenant), (tx) =>
    tx.$queryRaw<{ n: bigint }[]>`SELECT count(*) AS n FROM idempotency_records`.then((r) => Number(r[0]!.n)),
  );

describe('row-level security (prudent_app)', () => {
  it('shows a tenant its own rows', async () => {
    expect(await countIdempotency(a)).toBe(1);
  });

  it('hides them from another tenant, even with no WHERE clause', async () => {
    expect(await countIdempotency(b)).toBe(0);
  });

  it('shows NOTHING outside a tenant transaction (fail-closed, not fail-open)', async () => {
    const rows = await appDb.$queryRaw<{ n: bigint }[]>`SELECT count(*) AS n FROM idempotency_records`;
    expect(Number(rows[0]!.n)).toBe(0);
  });

  it('does not leak the tenant setting to the next user of the pooled connection', async () => {
    await countIdempotency(a); // sets app.tenant_id transaction-locally on the single connection
    const [row] = await appDb.$queryRaw<{ t: string | null }[]>`SELECT prudent_current_tenant()::text AS t`;
    expect(row!.t).toBeNull();
  });

  it('refuses to WRITE a row for another tenant from inside a tenant transaction', async () => {
    await expect(
      withTenantTx(
        appDb,
        tenantScope(a),
        (tx) =>
          tx.$executeRaw`INSERT INTO idempotency_records (tenant_id, key, request_hash, status, locked_until)
                       VALUES (${b}::uuid, 'cross-tenant-1', 'h', 'in_progress', now())`,
      ),
    ).rejects.toThrow(/row-level security/);
  });

  it('cannot see other tenants in the tenants table', async () => {
    const seen = await withTenantTx(
      appDb,
      tenantScope(a),
      (tx) => tx.$queryRaw<{ id: string }[]>`SELECT id::text FROM tenants`,
    );
    expect(seen.map((r) => r.id)).toEqual([a]);
  });
});
