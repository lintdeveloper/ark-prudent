import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import {
  appendAuditEvent,
  organizationScope,
  readAuditTrail,
  tenantScope,
  verifyAuditTrail,
  withOrganizationTx,
  withTenantTx,
} from '@ark-prudent/database';
import { app, newTenant, owner } from './clients';

const ownerDb = owner();
const appDb = app(10);
let tenant: string;
const prudentOrg = randomUUID();

beforeAll(async () => {
  tenant = await newTenant(ownerDb, 'audit');
  await ownerDb.$executeRaw`
    INSERT INTO organizations (id, tenant_id, type, name) VALUES (${prudentOrg}::uuid, ${tenant}::uuid, 'prudent', 'Prudent')`;
});
afterAll(async () => {
  await Promise.all([ownerDb.$disconnect(), appDb.$disconnect()]);
});

const append = (eventType: string, payload: Record<string, unknown>) =>
  withTenantTx(appDb, tenantScope(tenant), (tx) =>
    appendAuditEvent(tx, tenantScope(tenant), { id: randomUUID(), eventType, payload }),
  );
// Appends need only the tenant (they write, never read back). READING the trail is Prudent's: since
// S1/session-21 a transaction with no organization scope sees none of it (fail-closed).
const chain = () =>
  withOrganizationTx(appDb, organizationScope(tenantScope(tenant), prudentOrg), (tx) =>
    readAuditTrail(tx, tenantScope(tenant)),
  );
const chainWithoutOrganization = () =>
  withTenantTx(appDb, tenantScope(tenant), (tx) => readAuditTrail(tx, tenantScope(tenant)));

describe('audit trail hash chain (real database)', () => {
  it('links appended records into a chain that verifies after a round trip through Postgres', async () => {
    await append('monitoring_report.published', { reportId: 'r1', verifiedVolumeTonnes: '80' });
    await append('risk_alert.raised', { rule: 'procurement_shortfall', deviation: '0.20' });
    await append('repayment.recorded', { amount: '20000000', currency: 'NGN' });
    const records = await chain();
    expect(records.map((r) => r.seq)).toEqual([1n, 2n, 3n]);
    expect(verifyAuditTrail(records)).toEqual({ ok: true, length: 3 });
  });

  it('keeps seq gap-free and the chain valid under concurrent appends', async () => {
    await Promise.all(Array.from({ length: 20 }, (_, i) => append('monitoring_report.published', { i })));
    const records = await chain();
    expect(records.map((r) => r.seq)).toEqual(Array.from({ length: 23 }, (_, i) => BigInt(i + 1)));
    expect(verifyAuditTrail(records)).toMatchObject({ ok: true, length: 23 });
  });

  it('rolls the audit entry back with the transaction it belongs to', async () => {
    const before = (await chain()).length;
    await expect(
      withTenantTx(appDb, tenantScope(tenant), async (tx) => {
        await appendAuditEvent(tx, tenantScope(tenant), { id: randomUUID(), eventType: 'x.y', payload: {} });
        throw new Error('business step failed');
      }),
    ).rejects.toThrow('business step failed');
    expect((await chain()).length).toBe(before);
  });

  it('refuses UPDATE and DELETE even for the schema owner', async () => {
    await expect(
      ownerDb.$executeRaw`UPDATE audit_events SET payload = '{}' WHERE tenant_id = ${tenant}::uuid`,
    ).rejects.toThrow(/append-only: UPDATE refused/);
    await expect(
      ownerDb.$executeRaw`DELETE FROM audit_events WHERE tenant_id = ${tenant}::uuid`,
    ).rejects.toThrow(/append-only: DELETE refused/);
    await expect(ownerDb.$executeRaw`TRUNCATE audit_events`).rejects.toThrow(/append-only: TRUNCATE refused/);
  });

  it('the runtime role is refused by privileges before the trigger is even reached', async () => {
    await expect(
      withTenantTx(
        appDb,
        tenantScope(tenant),
        (tx) => tx.$executeRaw`UPDATE audit_events SET payload = '{}'`,
      ),
    ).rejects.toThrow(/permission denied/);
  });

  it('shows nothing to a transaction with no organization scope (S1/session-21)', async () => {
    await append('organization.created', { probe: true });
    expect((await chain()).length).toBeGreaterThan(0);
    expect(await chainWithoutOrganization()).toEqual([]);
  });
});
