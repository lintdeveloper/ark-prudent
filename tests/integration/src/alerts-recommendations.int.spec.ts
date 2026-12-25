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
 * Risk alerts, their observations and recommendations (ADR-027), exercised as the REAL runtime
 * role (prudent_app) with no WHERE clauses, so these prove what the database alone enforces.
 */
const ownerDb = owner();
const appDb = app(4);
let t1: string;
let t2: string;

beforeAll(async () => {
  t1 = await newTenant(ownerDb, 'alerts-1');
  t2 = await newTenant(ownerDb, 'alerts-2');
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
const MERIDIAN = 'TX-MERIDIAN-LITHIUM';

let sequence = 0;
/** A monitoring report on `transaction`, published by the verifier unless `publish` is false. */
async function report(tenant: string, transaction = ALPHA, publish = true): Promise<string> {
  const id = randomUUID();
  const analyst = sampleUserId(tenant, 'prudent-analyst');
  await as(tenant, 'prudent', async (tx) => {
    await tx.$executeRaw`
      INSERT INTO monitoring_reports (id, tenant_id, transaction_id, reference, revision, period_start, period_end,
        visit_dates, site_location, summary, contributor_user_ids, created_by_user_id, verified_volume)
      VALUES (${id}::uuid, ${tenant}::uuid, ${sampleTransactionId(tenant, transaction)}::uuid,
        ${`PMR-2026-${String(5000 + ++sequence)}`}, 1, '2026-12-01', '2026-12-20',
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

const insertAlert = (
  tenant: string,
  reportId: string,
  transaction = ALPHA,
  org: OrgKey = 'prudent',
  status = 'open',
) => {
  const id = randomUUID();
  return as(
    tenant,
    org,
    (tx) =>
      tx.$executeRaw`
      INSERT INTO risk_alerts (id, tenant_id, transaction_id, rule, status, severity, threshold_bps,
        raised_by_report_id, updated_at)
      VALUES (${id}::uuid, ${tenant}::uuid, ${sampleTransactionId(tenant, transaction)}::uuid,
        'procurement_shortfall', ${status}, 'high', 1000, ${reportId}::uuid, now())`,
  ).then(() => id);
};
const observe = (tenant: string, alertId: string, reportId: string, transaction = ALPHA) =>
  as(
    tenant,
    'prudent',
    (tx) =>
      tx.$executeRaw`
      INSERT INTO risk_alert_observations (id, tenant_id, alert_id, transaction_id, report_id, expected_volume,
        verified_volume, deviation_bps, threshold_bps, severity)
      VALUES (${randomUUID()}::uuid, ${tenant}::uuid, ${alertId}::uuid,
        ${sampleTransactionId(tenant, transaction)}::uuid, ${reportId}::uuid, 100, 80, 2000, 1000, 'high')`,
  );
const alertAs = (
  tenant: string,
  org: OrgKey,
  sql: (tx: Parameters<Parameters<typeof as>[2]>[0]) => Promise<unknown>,
) => as(tenant, org, sql);
const seenAlerts = (tenant: string, org: OrgKey, id: string) =>
  as(
    tenant,
    org,
    (tx) => tx.$queryRaw<{ id: string }[]>`SELECT id::text FROM risk_alerts WHERE id = ${id}::uuid`,
  ).then((rows) => rows.length);

/** A raised alert on Alpha with one observation; returns its id and the raising report. */
async function raised(tenant: string, transaction = ALPHA) {
  const reportId = await report(tenant, transaction);
  const alertId = await insertAlert(tenant, reportId, transaction);
  await observe(tenant, alertId, reportId, transaction);
  return { alertId, reportId };
}
const resolve = (tenant: string, id: string) =>
  as(
    tenant,
    'prudent',
    (tx) =>
      tx.$executeRaw`UPDATE risk_alerts SET status = 'resolved', resolved_at = now(),
      resolved_by_user_id = ${sampleUserId(tenant, 'prudent-admin')}::uuid, resolution_reason = 'Delivered.'
      WHERE id = ${id}::uuid`,
  );

describe('risk alerts', () => {
  it('are raised only open, and only by a published report in the tenant', async () => {
    const draftId = await report(t1, ALPHA, false);
    await expect(insertAlert(t1, draftId)).rejects.toThrow(/only by a published report/);
    const published = await report(t1, MERIDIAN);
    await expect(insertAlert(t1, published, MERIDIAN, 'prudent', 'cleared')).rejects.toThrow(/raised open/);
    const otherTenant = await report(t2, MERIDIAN);
    await expect(insertAlert(t1, otherTenant, MERIDIAN)).rejects.toThrow();
  });

  it('are raised only by Prudent', async () => {
    const r = await report(t1, MERIDIAN);
    await expect(insertAlert(t1, r, MERIDIAN, 'investor-b')).rejects.toThrow(/row-level security/);
    await expect(insertAlert(t1, r, MERIDIAN, 'meridian')).rejects.toThrow(/row-level security/);
  });

  it('allow one unresolved alert per transaction and rule; a new one only after resolution', async () => {
    const tenant = await newTenant(ownerDb, 'alerts-dedup');
    await seedSampleData(ownerDb, tenant, 'unused');
    const { alertId } = await raised(tenant);
    await expect(insertAlert(tenant, await report(tenant))).rejects.toThrow(/risk_alerts_one_unresolved/);
    await resolve(tenant, alertId);
    await expect(insertAlert(tenant, await report(tenant))).resolves.toBeTypeOf('string');
  });

  it('never change once resolved, never reopen, and never change identity or origin', async () => {
    const tenant = await newTenant(ownerDb, 'alerts-life');
    await seedSampleData(ownerDb, tenant, 'unused');
    const { alertId } = await raised(tenant);
    await expect(
      alertAs(
        tenant,
        'prudent',
        (tx) =>
          tx.$executeRaw`UPDATE risk_alerts SET raised_by_report_id = ${randomUUID()}::uuid WHERE id = ${alertId}::uuid`,
      ),
    ).rejects.toThrow(/identity and origin never change/);
    await resolve(tenant, alertId);
    await expect(
      alertAs(
        tenant,
        'prudent',
        (tx) => tx.$executeRaw`UPDATE risk_alerts SET severity = 'medium' WHERE id = ${alertId}::uuid`,
      ),
    ).rejects.toThrow(/resolved risk alert never changes/);
    await expect(observe(tenant, alertId, await report(tenant))).rejects.toThrow(/unresolved alert/);
  });

  it('move only along the lifecycle, and are cleared only by a published report', async () => {
    const tenant = await newTenant(ownerDb, 'alerts-moves');
    await seedSampleData(ownerDb, tenant, 'unused');
    const { alertId } = await raised(tenant);
    const draftId = await report(tenant, ALPHA, false);
    await expect(
      alertAs(
        tenant,
        'prudent',
        (tx) =>
          tx.$executeRaw`UPDATE risk_alerts SET status = 'cleared', cleared_at = now(),
          cleared_by_report_id = ${draftId}::uuid WHERE id = ${alertId}::uuid`,
      ),
    ).rejects.toThrow(/cleared only by a published report/);
    const good = await report(tenant);
    await alertAs(
      tenant,
      'prudent',
      (tx) =>
        tx.$executeRaw`UPDATE risk_alerts SET status = 'cleared', cleared_at = now(),
        cleared_by_report_id = ${good}::uuid WHERE id = ${alertId}::uuid`,
    );
    // The next compliant report observes it again and it stays cleared (review fix).
    expect(
      await alertAs(
        tenant,
        'prudent',
        (tx) => tx.$executeRaw`UPDATE risk_alerts SET updated_at = now() WHERE id = ${alertId}::uuid`,
      ),
    ).toBe(1);
    await expect(
      alertAs(
        tenant,
        'prudent',
        (tx) =>
          tx.$executeRaw`UPDATE risk_alerts SET status = 'acknowledged', cleared_at = NULL, cleared_by_report_id = NULL,
          acknowledged_at = now(), acknowledged_by_user_id = ${sampleUserId(tenant, 'prudent-admin')}::uuid
          WHERE id = ${alertId}::uuid`,
      ),
    ).rejects.toThrow(/cannot go from cleared to acknowledged/);
  });

  it('are never deleted, and their observations never change', async () => {
    const { alertId } = await raised(t2);
    await expect(
      alertAs(t2, 'prudent', (tx) => tx.$executeRaw`DELETE FROM risk_alerts WHERE id = ${alertId}::uuid`),
    ).rejects.toThrow(/append-only|permission denied/);
    await expect(
      alertAs(
        t2,
        'prudent',
        (tx) =>
          tx.$executeRaw`UPDATE risk_alert_observations SET verified_volume = 100 WHERE alert_id = ${alertId}::uuid`,
      ),
    ).rejects.toThrow(/permission denied/);
    await expect(
      ownerDb.$executeRaw`DELETE FROM risk_alert_observations WHERE alert_id = ${alertId}::uuid`,
    ).rejects.toThrow(/append-only/);
    await expect(ownerDb.$executeRaw`DELETE FROM risk_alerts WHERE id = ${alertId}::uuid`).rejects.toThrow(
      /append-only/,
    );
  });

  it('record only published reports as observations', async () => {
    const tenant = await newTenant(ownerDb, 'alerts-obs');
    await seedSampleData(ownerDb, tenant, 'unused');
    const { alertId } = await raised(tenant);
    await expect(observe(tenant, alertId, await report(tenant, ALPHA, false))).rejects.toThrow(
      /records a published report/,
    );
  });

  it('are seen by Prudent and both parties to the transaction, and nobody else (A4, A5)', async () => {
    const { alertId } = await raised(t1);
    expect(await seenAlerts(t1, 'prudent', alertId)).toBe(1);
    expect(await seenAlerts(t1, 'investor-a', alertId)).toBe(1);
    expect(await seenAlerts(t1, 'alpha', alertId)).toBe(1);
    expect(await seenAlerts(t1, 'investor-b', alertId)).toBe(0);
    expect(await seenAlerts(t1, 'horizon', alertId)).toBe(0);
    expect(await seenAlerts(t2, 'prudent', alertId)).toBe(0);
    const observations = (org: OrgKey) =>
      as(
        t1,
        org,
        (tx) =>
          tx.$queryRaw<unknown[]>`SELECT 1 FROM risk_alert_observations WHERE alert_id = ${alertId}::uuid`,
      ).then((r) => r.length);
    expect([
      await observations('investor-a'),
      await observations('investor-b'),
      await observations('horizon'),
    ]).toEqual([1, 0, 0]);
  });

  it('are acknowledged and resolved only by Prudent', async () => {
    const tenant = await newTenant(ownerDb, 'alerts-who');
    await seedSampleData(ownerDb, tenant, 'unused');
    const { alertId } = await raised(tenant);
    for (const org of ['investor-a', 'alpha'] as const) {
      const changed = await alertAs(
        tenant,
        org,
        (tx) =>
          tx.$executeRaw`UPDATE risk_alerts SET status = 'resolved', resolved_at = now(),
          resolved_by_user_id = ${sampleUserId(tenant, 'investor-a')}::uuid, resolution_reason = 'mine'
          WHERE id = ${alertId}::uuid`,
      ).catch((e: Error) => e.message);
      expect(String(changed)).toMatch(/row-level security|^0$/);
    }
    expect(
      (
        await ownerDb.$queryRaw<
          { status: string }[]
        >`SELECT status FROM risk_alerts WHERE id = ${alertId}::uuid`
      )[0]?.status,
    ).toBe('open');
  });
});

const recommend = (
  tenant: string,
  org: OrgKey = 'prudent',
  transaction = ALPHA,
  extra: { response?: string } = {},
) => {
  const id = randomUUID();
  return as(
    tenant,
    org,
    (tx) =>
      tx.$executeRaw`
      INSERT INTO recommendations (id, tenant_id, transaction_id, title, action, priority, responsible_party, due_date,
        created_by_user_id, investee_response, responded_by_user_id, responded_at, updated_at)
      VALUES (${id}::uuid, ${tenant}::uuid, ${sampleTransactionId(tenant, transaction)}::uuid, 'Close the gap',
        'Procure the remaining 20 t.', 'high', 'investee', '2027-01-15',
        ${sampleUserId(tenant, 'prudent-analyst')}::uuid, ${extra.response ?? null},
        ${extra.response ? sampleUserId(tenant, 'alpha-user') : null}::uuid, ${extra.response ? new Date() : null}, now())`,
  ).then(() => id);
};
const respond = (
  tenant: string,
  org: OrgKey,
  id: string,
  user: Parameters<typeof sampleUserId>[1] = 'alpha-user',
) =>
  as(
    tenant,
    org,
    (tx) =>
      tx.$executeRaw`UPDATE recommendations SET investee_response = 'Agreed.', responded_at = now(),
      responded_by_user_id = ${sampleUserId(tenant, user)}::uuid WHERE id = ${id}::uuid`,
  );
const close = (tenant: string, org: OrgKey, id: string) =>
  as(
    tenant,
    org,
    (tx) =>
      tx.$executeRaw`UPDATE recommendations SET status = 'done', closed_at = now(), closure_note = 'Seen on site.',
      closed_by_user_id = ${sampleUserId(tenant, 'prudent-admin')}::uuid WHERE id = ${id}::uuid`,
  );

describe('alerts from other sources (ADR-032)', () => {
  const HORIZON = 'TX-HORIZON-SOYBEANS';
  const analyst = (t: string) => sampleUserId(t, 'prudent-analyst');
  const milestone = (tenant: string, transaction = ALPHA) =>
    as(tenant, 'prudent', async (tx) => {
      const id = randomUUID();
      await tx.$executeRaw`
        INSERT INTO milestones (id, tenant_id, transaction_id, kind, title, due_date, status, created_by_user_id)
        VALUES (${id}::uuid, ${tenant}::uuid, ${sampleTransactionId(tenant, transaction)}::uuid, 'activity',
          'Warehouse audit', '2026-12-01', 'open', ${analyst(tenant)}::uuid)`;
      return id;
    });
  type Row = {
    rule: string;
    reportId?: string | null;
    threshold?: number | null;
    userId?: string | null;
    milestoneId?: string | null;
    title?: string | null;
    detail?: string | null;
    facts?: string | null;
    transaction?: string;
  };
  const insert = (tenant: string, r: Row) => {
    const id = randomUUID();
    return as(
      tenant,
      'prudent',
      (tx) => tx.$executeRaw`
        INSERT INTO risk_alerts (id, tenant_id, transaction_id, rule, status, severity, threshold_bps,
          raised_by_report_id, raised_by_user_id, milestone_id, title, detail, facts, updated_at)
        VALUES (${id}::uuid, ${tenant}::uuid, ${sampleTransactionId(tenant, r.transaction ?? HORIZON)}::uuid,
          ${r.rule}, 'open', 'medium', ${r.threshold ?? null}::int, ${r.reportId ?? null}::uuid,
          ${r.userId ?? null}::uuid, ${r.milestoneId ?? null}::uuid, ${r.title ?? null}, ${r.detail ?? null},
          ${r.facts ?? null}::jsonb, now())`,
    ).then(() => id);
  };
  const manual = (t: string, over: Partial<Row> = {}) =>
    insert(t, {
      rule: 'manual',
      userId: analyst(t),
      title: 'Roof damaged',
      detail: 'Seen on the visit.',
      ...over,
    });
  const price = (t: string, over: Partial<Row> = {}) =>
    insert(t, {
      rule: 'adverse_price',
      threshold: 1000,
      title: 'Market price below projection',
      facts: '{"perUnit":"1"}',
      ...over,
    });

  it('take exactly one origin per rule', async () => {
    await expect(manual(t1)).resolves.toBeTruthy();
    await expect(manual(t1, { userId: null })).rejects.toThrow(/risk_alerts_origin/);
    await expect(manual(t1, { title: '  ' })).rejects.toThrow(/risk_alerts_origin/);
    await expect(manual(t1, { detail: null })).rejects.toThrow(/risk_alerts_origin/);
    await expect(manual(t1, { threshold: 1000 })).rejects.toThrow(/risk_alerts_origin/);
    await expect(price(t1, { facts: null })).rejects.toThrow(/risk_alerts_origin/);
    await expect(price(t1, { userId: analyst(t1) })).rejects.toThrow(/risk_alerts_origin/);
    // No milestone: the trigger refuses before the CHECK is reached.
    await expect(insert(t1, { rule: 'milestone_overdue', title: 'x', facts: '{}' })).rejects.toThrow(
      /names a milestone of its own transaction/,
    );
    const m = await milestone(t1, HORIZON);
    await expect(insert(t1, { rule: 'milestone_overdue', milestoneId: m, facts: '{}' })).rejects.toThrow(
      /risk_alerts_origin/,
    );
    // A shortfall still needs its report, as before.
    await expect(insert(t1, { rule: 'procurement_shortfall', threshold: 1000 })).rejects.toThrow(
      /raised only by a published report/,
    );
    const r = await report(t1, HORIZON);
    await expect(
      insert(t1, { rule: 'procurement_shortfall', threshold: 1000, reportId: r, userId: analyst(t1) }),
    ).rejects.toThrow(/risk_alerts_origin/);
    await expect(insert(t1, { rule: 'something_else' })).rejects.toThrow(/risk_alerts_(rule|origin)/);
  });

  it('allow any number of manual alerts, one unresolved per rule, and one per milestone', async () => {
    await manual(t2);
    await expect(manual(t2)).resolves.toBeTruthy();
    const priced = await price(t2);
    await expect(price(t2)).rejects.toThrow(/risk_alerts_one_unresolved/);
    const m1 = await milestone(t2, HORIZON);
    const m2 = await milestone(t2, HORIZON);
    const late = (m: string) =>
      insert(t2, { rule: 'milestone_overdue', milestoneId: m, title: 'Milestone overdue', facts: '{}' });
    await late(m1);
    await expect(late(m2)).resolves.toBeTruthy();
    await expect(late(m1)).rejects.toThrow(/risk_alerts_one_unresolved/);
    await as(
      t2,
      'prudent',
      (tx) => tx.$executeRaw`UPDATE risk_alerts SET status = 'resolved', resolved_at = now(),
      resolved_by_user_id = ${analyst(t2)}::uuid, resolution_reason = 'Price recovered.' WHERE id = ${priced}::uuid`,
    );
    await expect(price(t2)).resolves.toBeTruthy();
  });

  it("name a milestone only of the alert's own transaction", async () => {
    const onAlpha = await milestone(t1, ALPHA);
    await expect(
      insert(t1, {
        rule: 'milestone_overdue',
        milestoneId: onAlpha,
        title: 'x',
        facts: '{}',
        transaction: HORIZON,
      }),
    ).rejects.toThrow(/a milestone alert names a milestone of its own transaction/);
  });

  it('clear a scheduled alert without a report; never clear a manual one; never change origin', async () => {
    const t = await newTenant(ownerDb, 'alerts-sources');
    await seedSampleData(ownerDb, t, 'unused');
    const p = await price(t);
    const clear = (id: string) =>
      as(
        t,
        'prudent',
        (tx) => tx.$executeRaw`UPDATE risk_alerts SET status = 'cleared', cleared_at = now(),
        facts = '{"perUnit":"2"}' WHERE id = ${id}::uuid`,
      );
    await expect(clear(p)).resolves.toBe(1);
    const m = await manual(t);
    await expect(clear(m)).rejects.toThrow(/risk_alerts_cleared_fields|only a scheduled rule/);
    for (const change of [
      `title = 'Other'`,
      `detail = 'Other'`,
      `raised_by_user_id = NULL`,
      `threshold_bps = 500`,
    ])
      await expect(
        as(t, 'prudent', (tx) =>
          tx.$executeRawUnsafe(`UPDATE risk_alerts SET ${change} WHERE id = $1::uuid`, m),
        ),
      ).rejects.toThrow(/identity and origin never change|risk_alerts_origin/);
    await expect(
      as(t, 'prudent', (tx) => tx.$executeRaw`UPDATE risk_alerts SET facts = '{}' WHERE id = ${m}::uuid`),
    ).rejects.toThrow(/risk_alerts_origin|only a scheduled rule/);
  });

  it('are raised only by Prudent', async () => {
    const id = randomUUID();
    await expect(
      as(
        t1,
        'investor-a',
        (tx) => tx.$executeRaw`
        INSERT INTO risk_alerts (id, tenant_id, transaction_id, rule, status, severity, raised_by_user_id, title, detail, updated_at)
        VALUES (${id}::uuid, ${t1}::uuid, ${sampleTransactionId(t1, HORIZON)}::uuid, 'manual', 'open', 'high',
          ${sampleUserId(t1, 'investor-a')}::uuid, 'x', 'y', now())`,
      ),
    ).rejects.toThrow(/row-level security/);
  });
});

describe('recommendations', () => {
  it('are recorded only by Prudent, open and unanswered', async () => {
    await expect(recommend(t1, 'alpha')).rejects.toThrow(/only Prudent records|row-level security/);
    await expect(recommend(t1, 'investor-a')).rejects.toThrow(/only Prudent records|row-level security/);
    await expect(recommend(t1, 'prudent', ALPHA, { response: 'pre-filled' })).rejects.toThrow(
      /open and unanswered/,
    );
  });

  it('need a due date when the investee is responsible', async () => {
    await expect(
      as(
        t1,
        'prudent',
        (tx) =>
          tx.$executeRaw`
          INSERT INTO recommendations (id, tenant_id, transaction_id, title, action, priority, responsible_party,
            created_by_user_id, updated_at)
          VALUES (${randomUUID()}::uuid, ${t1}::uuid, ${sampleTransactionId(t1, ALPHA)}::uuid, 'x', 'y', 'low',
            'investee', ${sampleUserId(t1, 'prudent-analyst')}::uuid, now())`,
      ),
    ).rejects.toThrow(/check constraint/);
  });

  it("take the investee's response once, from the investee of that transaction only", async () => {
    const id = await recommend(t1);
    await expect(respond(t1, 'prudent', id, 'prudent-admin')).rejects.toThrow(/only the investee responds/);
    await expect(respond(t1, 'investor-a', id, 'investor-a')).rejects.toThrow(
      /only the investee responds|row-level security/,
    );
    expect(await respond(t1, 'horizon', id, 'horizon-user')).toBe(0); // cannot even see it
    expect(await respond(t1, 'alpha', id)).toBe(1);
    await expect(respond(t1, 'alpha', id)).rejects.toThrow(/already responded/);
  });

  it('are closed only by Prudent, and never change after closing', async () => {
    const id = await recommend(t1);
    await expect(close(t1, 'alpha', id)).rejects.toThrow(/only Prudent closes/);
    expect(await close(t1, 'prudent', id)).toBe(1);
    await expect(respond(t1, 'alpha', id)).rejects.toThrow(/done recommendation never changes/);
  });

  it('never change their content, and are never deleted', async () => {
    const id = await recommend(t1);
    await expect(
      as(
        t1,
        'prudent',
        (tx) => tx.$executeRaw`UPDATE recommendations SET action = 'softer' WHERE id = ${id}::uuid`,
      ),
    ).rejects.toThrow(/content never changes/);
    await expect(ownerDb.$executeRaw`DELETE FROM recommendations WHERE id = ${id}::uuid`).rejects.toThrow(
      /append-only/,
    );
  });

  it('are seen by Prudent and both parties to the transaction only (A10, A4)', async () => {
    const id = await recommend(t1);
    const seen = (tenant: string, org: OrgKey) =>
      as(
        tenant,
        org,
        (tx) => tx.$queryRaw<unknown[]>`SELECT 1 FROM recommendations WHERE id = ${id}::uuid`,
      ).then((r) => r.length);
    expect([
      await seen(t1, 'prudent'),
      await seen(t1, 'investor-a'),
      await seen(t1, 'alpha'),
      await seen(t1, 'investor-b'),
      await seen(t1, 'horizon'),
      await seen(t2, 'prudent'),
    ]).toEqual([1, 1, 1, 0, 0, 0]);
  });
});
