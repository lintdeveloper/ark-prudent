import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  naira,
  organizationScope,
  sampleOrgId,
  sampleTransactionId,
  sampleUserId,
  seedSampleData,
  tenantScope,
  withOrganizationTx,
} from '@ark-prudent/database';
import { app, newTenant, owner } from './clients';

/**
 * Transaction closure and historical investor access (ADR-033), exercised as the REAL runtime role
 * (prudent_app) and, where it matters, as the schema owner: the database refuses an unsafe closure,
 * keeps the closed record final, and shows a closed transaction to its own investor only when the
 * grant was ended BY the closure.
 */
const ownerDb = owner();
const appDb = app(4);
const HORIZON = 'TX-HORIZON-SOYBEANS';
const ALPHA = 'TX-ALPHA-SESAME';

afterAll(async () => {
  await Promise.all([ownerDb.$disconnect(), appDb.$disconnect()]);
});

type OrgKey = Parameters<typeof sampleOrgId>[1];
type Tx = Parameters<Parameters<typeof withOrganizationTx>[2]>[0];
const as = <T>(tenant: string, org: OrgKey, fn: (tx: Tx) => Promise<T>) =>
  withOrganizationTx(appDb, organizationScope(tenantScope(tenant), sampleOrgId(tenant, org)), fn);
const txId = (tenant: string, ref = HORIZON) => sampleTransactionId(tenant, ref);
const admin = (tenant: string) => sampleUserId(tenant, 'prudent-admin');

/** A fresh tenant with Horizon's ₦50m repaid in full: closable. */
async function repaidTenant(name: string): Promise<string> {
  const tenant = await newTenant(ownerDb, name);
  await seedSampleData(ownerDb, tenant, 'unused');
  await as(
    tenant,
    'prudent',
    (tx) =>
      tx.$executeRaw`INSERT INTO principal_repayments (id, tenant_id, transaction_id, amount_kobo, received_on, reference, recorded_by_user_id)
        VALUES (gen_random_uuid(), ${tenant}::uuid, ${txId(tenant)}::uuid, ${naira(50_000_000)}, '2026-12-24',
                'RCPT-FULL', ${admin(tenant)}::uuid)`,
  );
  return tenant;
}

const closeTx = (tx: Tx, tenant: string, ref = HORIZON, by = admin(tenant)) =>
  tx.$executeRaw`UPDATE transactions SET status = 'closed', closed_at = now(), closed_by_user_id = ${by}::uuid,
                 closure_reason = 'Repaid in full' WHERE id = ${txId(tenant, ref)}::uuid`;
const endGrantByClosure = (tx: Tx, tenant: string, ref = HORIZON) =>
  tx.$executeRaw`UPDATE transaction_access_grants SET status = 'ended', end_kind = 'transaction_closed', ended_at = now(),
                 ended_by_user_id = ${admin(tenant)}::uuid, end_reason = 'Repaid in full'
                 WHERE transaction_id = ${txId(tenant, ref)}::uuid AND status = 'active'`;
/** Close as the application does: the transaction, then its grant, in one database transaction. */
const close = (tenant: string, ref = HORIZON) =>
  as(tenant, 'prudent', async (tx) => {
    await closeTx(tx, tenant, ref);
    await endGrantByClosure(tx, tenant, ref);
  });
const statusOf = async (tenant: string, ref = HORIZON) =>
  (
    await ownerDb.$queryRaw<
      { status: string }[]
    >`SELECT status FROM transactions WHERE id = ${txId(tenant, ref)}::uuid`
  )[0]!.status;
const references = (tenant: string, org: OrgKey) =>
  as(tenant, org, (tx) =>
    tx.$queryRaw<{ reference: string }[]>`SELECT reference FROM transactions ORDER BY reference`.then((r) =>
      r.map((x) => x.reference),
    ),
  );

describe('closing is refused unless it is safe (any writer)', () => {
  let tenant: string;
  beforeAll(async () => {
    tenant = await repaidTenant('close-refusals');
  });

  it('refuses while principal is outstanding, as the runtime role and as the schema owner', async () => {
    await expect(
      as(tenant, 'prudent', async (tx) => {
        await closeTx(tx, tenant, ALPHA);
      }),
    ).rejects.toThrow(/cannot close while principal of 8000000000 kobo is outstanding/);
    await expect(
      ownerDb.$executeRaw`UPDATE transactions SET status = 'closed', closed_at = now(),
        closed_by_user_id = ${admin(tenant)}::uuid, closure_reason = 'x' WHERE id = ${txId(tenant, ALPHA)}::uuid`,
    ).rejects.toThrow(/principal of .* is outstanding/);
    expect(await statusOf(tenant, ALPHA)).toBe('active');
  });

  it('refuses a closure that leaves the investor access active, at commit, and rolls it all back', async () => {
    await expect(
      as(tenant, 'prudent', async (tx) => {
        await closeTx(tx, tenant);
      }),
    ).rejects.toThrow(/ends its investor access in the same transaction/);
    expect(await statusOf(tenant)).toBe('active');
  });

  it('refuses ending a grant BY the closure while the transaction is still active', async () => {
    await expect(as(tenant, 'prudent', (tx) => endGrantByClosure(tx, tenant))).rejects.toThrow(
      /only when the transaction is closed/,
    );
  });

  it('refuses a backdated closure, a closure that also changes terms, and a blank reason', async () => {
    await expect(
      as(
        tenant,
        'prudent',
        (tx) =>
          tx.$executeRaw`UPDATE transactions SET status = 'closed', closed_at = now() - interval '1 day',
          closed_by_user_id = ${admin(tenant)}::uuid, closure_reason = 'x' WHERE id = ${txId(tenant)}::uuid`,
      ),
    ).rejects.toThrow(/not backdated/);
    await expect(
      as(
        tenant,
        'prudent',
        (tx) =>
          tx.$executeRaw`UPDATE transactions SET status = 'closed', closed_at = now(), deviation_threshold_bps = 500,
          closed_by_user_id = ${admin(tenant)}::uuid, closure_reason = 'x' WHERE id = ${txId(tenant)}::uuid`,
      ),
    ).rejects.toThrow(/changes nothing but its status/);
    await expect(
      as(
        tenant,
        'prudent',
        (tx) =>
          tx.$executeRaw`UPDATE transactions SET status = 'closed', closed_at = now(),
          closed_by_user_id = ${admin(tenant)}::uuid, closure_reason = '   ' WHERE id = ${txId(tenant)}::uuid`,
      ),
    ).rejects.toThrow(/transactions_closure_recorded/);
  });

  it('refuses naming anyone but active Prudent staff of this workspace as the closer', async () => {
    await expect(
      as(tenant, 'prudent', (tx) => closeTx(tx, tenant, HORIZON, sampleUserId(tenant, 'horizon-user'))),
    ).rejects.toThrow(/only active Prudent staff/);
  });

  it('refuses a party closing at all (row-level security on the write)', async () => {
    for (const party of ['horizon', 'investor-a'] as const)
      await expect(as(tenant, party, (tx) => closeTx(tx, tenant))).rejects.toThrow(/row-level security/);
  });

  it('refuses closing with an open milestone, an unfinished report or an open recommendation', async () => {
    const milestone = randomUUID();
    await as(
      tenant,
      'prudent',
      (tx) =>
        tx.$executeRaw`INSERT INTO milestones (id, tenant_id, transaction_id, kind, title, due_date, status, created_by_user_id)
          VALUES (${milestone}::uuid, ${tenant}::uuid, ${txId(tenant)}::uuid, 'activity', 'Still open', '2026-12-31',
                  'open', ${sampleUserId(tenant, 'prudent-analyst')}::uuid)`,
    );
    await expect(close(tenant)).rejects.toThrow(
      /open milestone, an unfinished report or an open recommendation/,
    );
    // Milestones are append-only: cancel it, as a person would, and the closure goes through.
    await as(
      tenant,
      'prudent',
      (tx) =>
        tx.$executeRaw`UPDATE milestones SET status = 'cancelled', cancelled_at = now(), cancel_reason = 'Not needed',
          cancelled_by_user_id = ${admin(tenant)}::uuid, updated_at = now() WHERE id = ${milestone}::uuid`,
    );
    await close(tenant);
    expect(await statusOf(tenant)).toBe('closed');
  });
});

describe('a closed transaction', () => {
  let tenant: string;
  let alertId: string;
  beforeAll(async () => {
    tenant = await repaidTenant('closed');
    // An alert left open at closure: staff may still resolve it afterwards.
    alertId = randomUUID();
    await as(
      tenant,
      'prudent',
      (tx) =>
        tx.$executeRaw`INSERT INTO risk_alerts (id, tenant_id, transaction_id, rule, status, severity, raised_by_user_id, title, detail, updated_at)
          VALUES (${alertId}::uuid, ${tenant}::uuid, ${txId(tenant)}::uuid, 'manual', 'open', 'medium',
                  ${sampleUserId(tenant, 'prudent-analyst')}::uuid, 'Buyer delay', 'The offtaker paid late.', now())`,
    );
    await close(tenant);
  });

  it('records who closed it, when and why, and the grant ended BY the closure', async () => {
    const [row] = await ownerDb.$queryRaw<
      { status: string; by: string; reason: string; grant: string; kind: string }[]
    >`SELECT t.status, t.closed_by_user_id::text AS by, t.closure_reason AS reason, g.status AS grant, g.end_kind AS kind
        FROM transactions t JOIN transaction_access_grants g ON g.transaction_id = t.id WHERE t.id = ${txId(tenant)}::uuid`;
    expect(row).toEqual({
      status: 'closed',
      by: admin(tenant),
      reason: 'Repaid in full',
      grant: 'ended',
      kind: 'transaction_closed',
    });
  });

  it('stays visible, read-only, to the investor that financed it, and to its investee', async () => {
    expect(await references(tenant, 'investor-a')).toEqual([ALPHA, HORIZON]);
    expect(await references(tenant, 'horizon')).toEqual([HORIZON]);
    const seen = (org: OrgKey) =>
      as(tenant, org, (tx) =>
        Promise.all([
          tx.$queryRaw<
            unknown[]
          >`SELECT 1 FROM principal_repayments WHERE transaction_id = ${txId(tenant)}::uuid`,
          tx.$queryRaw<unknown[]>`SELECT 1 FROM risk_alerts WHERE transaction_id = ${txId(tenant)}::uuid`,
          tx.$queryRaw<
            unknown[]
          >`SELECT 1 FROM transaction_access_grants WHERE transaction_id = ${txId(tenant)}::uuid`,
        ]).then((r) => r.map((x) => x.length)),
      );
    expect(await seen('investor-a')).toEqual([1, 1, 1]);
    expect(await seen('horizon')).toEqual([1, 1, 1]);
  });

  it('is never visible to another investor of the tenant', async () => {
    expect(await references(tenant, 'investor-b')).toEqual(['TX-MERIDIAN-LITHIUM']);
    const [n] = await as(
      tenant,
      'investor-b',
      (tx) =>
        tx.$queryRaw<{ n: number }[]>`SELECT count(*)::int AS n FROM principal_repayments
                                       WHERE transaction_id = ${txId(tenant)}::uuid`,
    );
    expect(n!.n).toBe(0);
  });

  it('never changes and never reopens, for the runtime role or the schema owner', async () => {
    await expect(
      as(
        tenant,
        'prudent',
        (tx) =>
          tx.$executeRaw`UPDATE transactions SET deviation_threshold_bps = 500 WHERE id = ${txId(tenant)}::uuid`,
      ),
    ).rejects.toThrow(/closed transaction never changes/);
    await expect(
      ownerDb.$executeRaw`UPDATE transactions SET status = 'active', closed_at = NULL, closed_by_user_id = NULL,
        closure_reason = NULL WHERE id = ${txId(tenant)}::uuid`,
    ).rejects.toThrow(/closed transaction never changes/);
    await expect(
      ownerDb.$executeRaw`UPDATE transaction_access_grants SET status = 'active', end_kind = NULL
        WHERE transaction_id = ${txId(tenant)}::uuid`,
    ).rejects.toThrow(/ended access grant cannot change/);
  });

  it('takes no new record under it, even from Prudent or the schema owner', async () => {
    const analyst = sampleUserId(tenant, 'prudent-analyst');
    const writes: [string, (tx: Tx | typeof ownerDb) => Promise<unknown>][] = [
      [
        'repayment',
        (tx) =>
          tx.$executeRaw`INSERT INTO principal_repayments (id, tenant_id, transaction_id, amount_kobo, received_on, reference, recorded_by_user_id)
            VALUES (gen_random_uuid(), ${tenant}::uuid, ${txId(tenant)}::uuid, 1, '2026-12-24', 'LATE', ${admin(tenant)}::uuid)`,
      ],
      [
        'milestone',
        (tx) =>
          tx.$executeRaw`INSERT INTO milestones (id, tenant_id, transaction_id, kind, title, due_date, status, created_by_user_id)
            VALUES (gen_random_uuid(), ${tenant}::uuid, ${txId(tenant)}::uuid, 'activity', 'Late', '2026-12-31', 'open', ${analyst}::uuid)`,
      ],
      [
        'manual alert',
        (tx) =>
          tx.$executeRaw`INSERT INTO risk_alerts (id, tenant_id, transaction_id, rule, status, severity, raised_by_user_id, title, detail, updated_at)
            VALUES (gen_random_uuid(), ${tenant}::uuid, ${txId(tenant)}::uuid, 'manual', 'open', 'low', ${analyst}::uuid, 'x', 'y', now())`,
      ],
      [
        'recommendation',
        (tx) =>
          tx.$executeRaw`INSERT INTO recommendations (id, tenant_id, transaction_id, title, action, priority, responsible_party, due_date,
              created_by_user_id, updated_at)
            VALUES (gen_random_uuid(), ${tenant}::uuid, ${txId(tenant)}::uuid, 'x', 'y', 'low', 'investee', '2027-01-15', ${analyst}::uuid, now())`,
      ],
      [
        'report',
        (tx) =>
          tx.$executeRaw`INSERT INTO monitoring_reports (id, tenant_id, transaction_id, reference, period_start, period_end, visit_dates,
              site_location, summary, contributor_user_ids, created_by_user_id)
            VALUES (gen_random_uuid(), ${tenant}::uuid, ${txId(tenant)}::uuid, 'PMR-LATE-0001', '2026-12-01', '2026-12-20',
              ARRAY['2026-12-10']::date[], 'Kano', 'Late visit.', ARRAY[${analyst}::uuid], ${analyst}::uuid)`,
      ],
    ];
    for (const [what, write] of writes) {
      await expect(as(tenant, 'prudent', write), `${what} as Prudent`).rejects.toThrow(
        /the transaction is closed/,
      );
      // As the owner (no organization context) the recommendation guard, which runs first, refuses
      // it as not Prudent's: refused either way.
      await expect(write(ownerDb), `${what} as owner`).rejects.toThrow(
        what === 'recommendation'
          ? /the transaction is closed|only Prudent records/
          : /the transaction is closed/,
      );
    }
  });

  it('lets staff resolve an alert left on it, and nothing else about the alert', async () => {
    await expect(
      as(
        tenant,
        'prudent',
        (tx) => tx.$executeRaw`UPDATE risk_alerts SET severity = 'high' WHERE id = ${alertId}::uuid`,
      ),
    ).rejects.toThrow(/the transaction is closed/);
    expect(
      await as(
        tenant,
        'prudent',
        (tx) =>
          tx.$executeRaw`UPDATE risk_alerts SET status = 'resolved', resolved_at = now(),
            resolved_by_user_id = ${admin(tenant)}::uuid, resolution_reason = 'Settled with the deal', updated_at = now()
            WHERE id = ${alertId}::uuid`,
      ),
    ).toBe(1);
  });

  it('gives its investor no write at all: the closed guard or row-level security refuses', async () => {
    await expect(
      as(
        tenant,
        'investor-a',
        (tx) =>
          tx.$executeRaw`INSERT INTO principal_repayments (id, tenant_id, transaction_id, amount_kobo, received_on, reference, recorded_by_user_id)
            VALUES (gen_random_uuid(), ${tenant}::uuid, ${txId(tenant)}::uuid, 1, '2026-12-24', 'FORGED', ${sampleUserId(tenant, 'investor-a')}::uuid)`,
      ),
      // A BEFORE trigger runs ahead of the RLS write check, so the closed guard answers first.
    ).rejects.toThrow(/the transaction is closed|row-level security/);
    await expect(
      as(
        tenant,
        'investor-a',
        (tx) =>
          tx.$executeRaw`UPDATE transaction_access_grants SET end_reason = 'mine' WHERE transaction_id = ${txId(tenant)}::uuid`,
      ),
    ).rejects.toThrow(/row-level security|ended access grant cannot change/);
  });
});

describe('a grant ended any OTHER way ends sight, closed or not', () => {
  it('hides the transaction from the investor, and closing it later ends nothing more and restores nothing', async () => {
    const tenant = await repaidTenant('ended-otherwise');
    await as(
      tenant,
      'prudent',
      (tx) =>
        tx.$executeRaw`UPDATE transaction_access_grants SET status = 'ended', end_kind = 'access_ended', ended_at = now(),
          ended_by_user_id = ${admin(tenant)}::uuid, end_reason = 'Agreement ended early'
          WHERE transaction_id = ${txId(tenant)}::uuid`,
    );
    expect(await references(tenant, 'investor-a')).toEqual([ALPHA]);
    // Closing needs only that no ACTIVE grant survives; this one already ended.
    await as(tenant, 'prudent', (tx) => closeTx(tx, tenant));
    expect(await statusOf(tenant)).toBe('closed');
    expect(await references(tenant, 'investor-a')).toEqual([ALPHA]);
    expect(await references(tenant, 'horizon')).toEqual([HORIZON]);
  });
});
