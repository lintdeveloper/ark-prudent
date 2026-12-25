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
} from '@ark-prudent/database';
import { app, newTenant, owner } from './clients';

/**
 * Milestones (ADR-030), exercised as the REAL runtime role (prudent_app) with no WHERE clauses, so
 * these prove what the database alone enforces: who sees them, who writes them, their shape, their
 * term, and that they are achieved only from a published report and never deleted.
 */
const ownerDb = owner();
const appDb = app(4);
let t1: string;
let t2: string;

beforeAll(async () => {
  t1 = await newTenant(ownerDb, 'milestones-1');
  t2 = await newTenant(ownerDb, 'milestones-2');
  await seedSampleData(ownerDb, t1, 'unused');
  await seedSampleData(ownerDb, t2, 'unused');
});
afterAll(async () => {
  await Promise.all([ownerDb.$disconnect(), appDb.$disconnect()]);
});

type OrgKey = Parameters<typeof sampleOrgId>[1];
const as = <T>(tenant: string, org: OrgKey, fn: Parameters<typeof withOrganizationTx<T>>[2]) =>
  withOrganizationTx(appDb, organizationScope(tenantScope(tenant), sampleOrgId(tenant, org)), fn);
const ALPHA = 'TX-ALPHA-SESAME';

let sequence = 0;
async function report(tenant: string, publish: boolean): Promise<string> {
  const id = randomUUID();
  const analyst = sampleUserId(tenant, 'prudent-analyst');
  await as(tenant, 'prudent', async (tx) => {
    await tx.$executeRaw`
      INSERT INTO monitoring_reports (id, tenant_id, transaction_id, reference, revision, period_start, period_end,
        visit_dates, site_location, summary, contributor_user_ids, created_by_user_id, verified_volume)
      VALUES (${id}::uuid, ${tenant}::uuid, ${sampleTransactionId(tenant, ALPHA)}::uuid,
        ${`PMR-2026-${String(7000 + ++sequence)}`}, 1, '2026-12-01', '2026-12-20',
        ARRAY['2026-12-10']::date[], 'Dawanau, Kano', 'Count.', ARRAY[${analyst}]::uuid[], ${analyst}::uuid, 80)`;
    if (!publish) return;
    await tx.$executeRaw`UPDATE monitoring_reports SET status = 'submitted', submitted_at = now(),
      submitted_by_user_id = ${analyst}::uuid WHERE id = ${id}::uuid`;
    await tx.$executeRaw`UPDATE monitoring_reports SET status = 'published', published_at = now(),
      issues_found = true, published_by_user_id = ${sampleUserId(tenant, 'prudent-verifier')}::uuid
      WHERE id = ${id}::uuid`;
  });
  return id;
}

function insert(
  tenant: string,
  org: OrgKey,
  m: { kind: string; dueDate?: string; volume?: string | null; amount?: bigint | null; status?: string },
) {
  const id = randomUUID();
  return as(tenant, org, async (tx) => {
    await tx.$executeRaw`
      INSERT INTO milestones (id, tenant_id, transaction_id, kind, title, due_date, target_volume, target_amount_kobo,
        status, created_by_user_id)
      VALUES (${id}::uuid, ${tenant}::uuid, ${sampleTransactionId(tenant, ALPHA)}::uuid, ${m.kind}, 'A milestone',
        ${m.dueDate ?? '2026-12-31'}::date, ${m.volume ?? null}::numeric, ${m.amount ?? null}, ${m.status ?? 'open'},
        ${sampleUserId(tenant, 'prudent-analyst')}::uuid)`;
    return id;
  });
}
const activity = (tenant = t1) => insert(tenant, 'prudent', { kind: 'activity' });
const achieve = (tenant: string, id: string, reportId: string) =>
  as(
    tenant,
    'prudent',
    (tx) => tx.$executeRaw`
    UPDATE milestones SET status = 'achieved', achieved_by_report_id = ${reportId}::uuid,
           achieved_by_user_id = ${sampleUserId(tenant, 'prudent-analyst')}::uuid, achieved_at = now()
     WHERE id = ${id}::uuid`,
  );

describe('milestones', () => {
  it('are set only by Prudent, and only open', async () => {
    await expect(insert(t1, 'alpha', { kind: 'activity' })).rejects.toThrow(/row-level security/);
    await expect(insert(t1, 'investor-a', { kind: 'activity' })).rejects.toThrow(/row-level security/);
    await expect(insert(t1, 'prudent', { kind: 'activity', status: 'achieved' })).rejects.toThrow();
    // A well-formed cancelled row passes every CHECK; only the trigger refuses it.
    await expect(
      as(
        t1,
        'prudent',
        (tx) => tx.$executeRaw`
        INSERT INTO milestones (id, tenant_id, transaction_id, kind, title, due_date, status, cancelled_at,
          cancel_reason, cancelled_by_user_id, created_by_user_id)
        VALUES (${randomUUID()}::uuid, ${t1}::uuid, ${sampleTransactionId(t1, ALPHA)}::uuid, 'activity',
          'Born cancelled', '2026-12-31', 'cancelled', now(), 'never open',
          ${sampleUserId(t1, 'prudent-admin')}::uuid, ${sampleUserId(t1, 'prudent-analyst')}::uuid)`,
      ),
    ).rejects.toThrow(/set open/);
    expect(await activity()).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('carry the target their kind needs, and nothing else', async () => {
    await expect(insert(t1, 'prudent', { kind: 'procurement' })).rejects.toThrow(
      /milestones_target_fits_kind/,
    );
    await expect(insert(t1, 'prudent', { kind: 'activity', volume: '5' })).rejects.toThrow(
      /milestones_target_fits_kind/,
    );
    await expect(insert(t1, 'prudent', { kind: 'repayment', volume: '5', amount: 1n })).rejects.toThrow(
      /milestones_target_fits_kind/,
    );
    await expect(insert(t1, 'prudent', { kind: 'gossip' })).rejects.toThrow(/milestones_kind/);
    await insert(t1, 'prudent', { kind: 'procurement', volume: '100' });
    await insert(t1, 'prudent', { kind: 'repayment', amount: 3_000_000_000n });
  });

  it("are due within the transaction's term, and never repay more than the capital", async () => {
    // Alpha runs 2026-10-01 to 2027-03-31 with ₦100m deployed.
    await expect(insert(t1, 'prudent', { kind: 'activity', dueDate: '2026-09-30' })).rejects.toThrow(
      /start and maturity/,
    );
    await expect(insert(t1, 'prudent', { kind: 'activity', dueDate: '2027-04-01' })).rejects.toThrow(
      /start and maturity/,
    );
    await insert(t1, 'prudent', { kind: 'activity', dueDate: '2027-03-31' });
    await expect(insert(t1, 'prudent', { kind: 'repayment', amount: 10_000_000_001n })).rejects.toThrow(
      /cannot exceed the capital/,
    );
    const id = await activity();
    await expect(
      as(
        t1,
        'prudent',
        (tx) => tx.$executeRaw`UPDATE milestones SET due_date = '2027-05-01' WHERE id = ${id}::uuid`,
      ),
    ).rejects.toThrow(/start and maturity/);
  });

  it("are never filed against another tenant's transaction", async () => {
    await expect(
      as(
        t1,
        'prudent',
        (tx) => tx.$executeRaw`
        INSERT INTO milestones (id, tenant_id, transaction_id, kind, title, due_date, target_amount_kobo,
          created_by_user_id)
        VALUES (${randomUUID()}::uuid, ${t1}::uuid, ${sampleTransactionId(t2, ALPHA)}::uuid, 'repayment',
          'Cross-tenant', '2030-01-01', 999999999999999, ${sampleUserId(t1, 'prudent-analyst')}::uuid)`,
      ),
    ).rejects.toThrow(/in its own tenant/);
  });

  it("can still be cancelled after the transaction's term moves under them", async () => {
    const t3 = await newTenant(ownerDb, 'milestones-3');
    await seedSampleData(ownerDb, t3, 'unused');
    const id = await insert(t3, 'prudent', { kind: 'activity', dueDate: '2027-03-01' });
    await ownerDb.$executeRaw`UPDATE transactions SET maturity_date = '2027-02-01'
      WHERE id = ${sampleTransactionId(t3, ALPHA)}::uuid`;
    await as(
      t3,
      'prudent',
      (tx) => tx.$executeRaw`
      UPDATE milestones SET status = 'cancelled', cancelled_at = now(), cancel_reason = 'Term shortened',
             cancelled_by_user_id = ${sampleUserId(t3, 'prudent-admin')}::uuid WHERE id = ${id}::uuid`,
    );
    const [row] = await ownerDb.$queryRaw<
      { status: string }[]
    >`SELECT status FROM milestones WHERE id = ${id}::uuid`;
    expect(row!.status).toBe('cancelled');
  });

  it('carry a note only when achieved', async () => {
    const id = await activity();
    await expect(
      as(
        t1,
        'prudent',
        (tx) => tx.$executeRaw`UPDATE milestones SET achievement_note = 'early' WHERE id = ${id}::uuid`,
      ),
    ).rejects.toThrow(/milestones_note_only_when_achieved/);
  });

  it('carry a canceller only when cancelled', async () => {
    const id = await activity();
    await expect(
      as(
        t1,
        'prudent',
        (tx) => tx.$executeRaw`
        UPDATE milestones SET cancelled_by_user_id = ${sampleUserId(t1, 'prudent-admin')}::uuid WHERE id = ${id}::uuid`,
      ),
    ).rejects.toThrow(/milestones_cancelled_by/);
  });

  it('are achieved only from a published report on their transaction, and only activities', async () => {
    const draft = await report(t1, false);
    const published = await report(t1, true);
    const id = await activity();
    await expect(achieve(t1, id, draft)).rejects.toThrow(/published report/);
    await achieve(t1, id, published);
    const volume = await insert(t1, 'prudent', { kind: 'procurement', volume: '100' });
    await expect(achieve(t1, volume, published)).rejects.toThrow(/milestones_achieved_fields/);
  });

  it('never change once achieved or cancelled, never change kind, and are never deleted', async () => {
    const published = await report(t1, true);
    const done = await activity();
    await achieve(t1, done, published);
    await expect(
      as(
        t1,
        'prudent',
        (tx) => tx.$executeRaw`UPDATE milestones SET title = 'Renamed' WHERE id = ${done}::uuid`,
      ),
    ).rejects.toThrow(/achieved milestone never changes/);
    const gone = await activity();
    await as(
      t1,
      'prudent',
      (tx) => tx.$executeRaw`
      UPDATE milestones SET status = 'cancelled', cancelled_at = now(), cancel_reason = 'No longer needed',
             cancelled_by_user_id = ${sampleUserId(t1, 'prudent-admin')}::uuid WHERE id = ${gone}::uuid`,
    );
    await expect(
      as(
        t1,
        'prudent',
        (tx) => tx.$executeRaw`UPDATE milestones SET status = 'open' WHERE id = ${gone}::uuid`,
      ),
    ).rejects.toThrow(/cancelled milestone never changes/);
    const open = await activity();
    await expect(
      as(
        t1,
        'prudent',
        (tx) => tx.$executeRaw`UPDATE milestones SET kind = 'procurement' WHERE id = ${open}::uuid`,
      ),
    ).rejects.toThrow(/identity and kind never change/);
    await expect(ownerDb.$executeRaw`DELETE FROM milestones WHERE id = ${open}::uuid`).rejects.toThrow();
  });

  it('are seen by Prudent and both parties to the transaction, and nobody else (A4, A5)', async () => {
    const id = await activity();
    const seen = (tenant: string, org: OrgKey) =>
      as(tenant, org, (tx) => tx.$queryRaw<unknown[]>`SELECT 1 FROM milestones WHERE id = ${id}::uuid`).then(
        (r) => r.length,
      );
    expect([
      await seen(t1, 'prudent'),
      await seen(t1, 'investor-a'),
      await seen(t1, 'alpha'),
      await seen(t1, 'investor-b'),
      await seen(t1, 'horizon'),
      await seen(t2, 'prudent'),
    ]).toEqual([1, 1, 1, 0, 0, 0]);
  });

  it('are changed by no one outside Prudent: the parties can read a milestone, never write it', async () => {
    const id = await activity();
    for (const org of ['alpha', 'investor-a'] as const)
      await expect(
        as(t1, org, (tx) => tx.$executeRaw`UPDATE milestones SET title = 'Mine now' WHERE id = ${id}::uuid`),
        org,
      ).rejects.toThrow(/row-level security/);
  });
});
