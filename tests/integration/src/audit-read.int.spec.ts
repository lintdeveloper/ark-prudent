import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  appendAuditEvent,
  organizationScope,
  sampleOrgId,
  sampleTransactionId,
  seedSampleData,
  tenantScope,
  withOrganizationTx,
  withTenantTx,
} from '@ark-prudent/database';
import { app, newTenant, owner } from './clients';

/**
 * Who reads the audit trail (ADR-032), as the real runtime role. Prudent reads all of it; a party
 * reads only the history of transactions it can see, of the kinds a party is shown; nobody reads
 * another tenant's. Anyone acting may still append.
 */
const ownerDb = owner();
const appDb = app(2);
let t: string;
let other: string;

type OrgKey = Parameters<typeof sampleOrgId>[1];
const readAs = (tenant: string, org: OrgKey) =>
  withOrganizationTx(
    appDb,
    organizationScope(tenantScope(tenant), sampleOrgId(tenant, org)),
    (tx) =>
      tx.$queryRaw<{ event_type: string; tx: string | null }[]>`
      SELECT event_type, payload ->> 'transactionId' AS tx FROM audit_events ORDER BY seq`,
  );
const append = (tenant: string, eventType: string, payload: Record<string, unknown>) =>
  withTenantTx(appDb, tenantScope(tenant), (tx) =>
    appendAuditEvent(tx, tenantScope(tenant), { id: randomUUID(), eventType, payload }),
  );

beforeAll(async () => {
  t = await newTenant(ownerDb, 'audit-read');
  other = await newTenant(ownerDb, 'audit-read-other');
  await seedSampleData(ownerDb, t, 'unused');
  await seedSampleData(ownerDb, other, 'unused');
  const alpha = sampleTransactionId(t, 'TX-ALPHA-SESAME');
  const meridian = sampleTransactionId(t, 'TX-MERIDIAN-LITHIUM');
  await append(t, 'monitoring_report.drafted', { transactionId: alpha });
  await append(t, 'monitoring_report.returned', { transactionId: alpha, remarks: 'Recount bay 3' });
  await append(t, 'monitoring_report.published', { transactionId: alpha });
  await append(t, 'repayment.recorded', { transactionId: meridian });
  await append(t, 'membership.suspended', { membershipId: randomUUID() });
  await append(other, 'repayment.recorded', { transactionId: sampleTransactionId(other, 'TX-ALPHA-SESAME') });
});
afterAll(async () => {
  await Promise.all([ownerDb.$disconnect(), appDb.$disconnect()]);
});

describe('the audit trail', () => {
  it('is read whole by Prudent, and only within its own tenant', async () => {
    expect((await readAs(t, 'prudent')).map((r) => r.event_type)).toEqual([
      'monitoring_report.drafted',
      'monitoring_report.returned',
      'monitoring_report.published',
      'repayment.recorded',
      'membership.suspended',
    ]);
  });

  it('shows a party only the shown kinds, on transactions it can see', async () => {
    const alpha = sampleTransactionId(t, 'TX-ALPHA-SESAME');
    // Investor A funds Alpha, not Meridian: the publication, never the draft, the review return or
    // Meridian's repayment, and nothing about memberships.
    expect(await readAs(t, 'investor-a')).toEqual([{ event_type: 'monitoring_report.published', tx: alpha }]);
    expect(await readAs(t, 'alpha')).toEqual([{ event_type: 'monitoring_report.published', tx: alpha }]);
    expect((await readAs(t, 'investor-b')).map((r) => r.event_type)).toEqual(['repayment.recorded']);
    expect(await readAs(t, 'horizon')).toEqual([]);
  });

  it('still takes appends from a party acting', async () => {
    await withOrganizationTx(appDb, organizationScope(tenantScope(t), sampleOrgId(t, 'alpha')), (tx) =>
      appendAuditEvent(tx, tenantScope(t), {
        id: randomUUID(),
        eventType: 'recommendation.answered',
        payload: { transactionId: sampleTransactionId(t, 'TX-ALPHA-SESAME') },
      }),
    );
    expect((await readAs(t, 'alpha')).map((r) => r.event_type)).toEqual([
      'monitoring_report.published',
      'recommendation.answered',
    ]);
  });
});
