import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createPrudentApi, createPrudentClient, type PrudentApi } from '@ark-prudent/api-client';
import {
  createDatabaseClient,
  sampleEmailDomain,
  sampleTransactionId,
  sampleUserEmail,
  seedSampleData,
} from '@ark-prudent/database';
import { type SampleUserKey, writeSampleHistory } from '@ark-prudent/sample-history';
import { type Started, httpOk, startProcess, waitFor } from './processes';
import { RUN_PASSWORD, runPasswordHash } from './session';

/**
 * `pnpm db:story` (tools/sample-history): the sample book's monitoring history, written through the
 * API. What it must hold: the history lands in full; a second run writes nothing; and a run that
 * finds the history half-written (a run that stopped, a report someone drafted by hand) finishes it
 * rather than skipping or duplicating. Each case gets its own tenant; the counts are the database's.
 */
const PORT = 3200;
const API = `http://127.0.0.1:${PORT}`;
const owner = createDatabaseClient({
  connectionString: process.env.MIGRATION_DATABASE_URL!,
  applicationName: 'e2e-sample-history',
});
let api: Started;
let evidenceDir: string;

beforeAll(async () => {
  const { mkdtemp } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  evidenceDir = await mkdtemp(join(tmpdir(), 'e2e-history-evidence-'));
  api = startProcess('apps/prudent-platform/dist/main.js', {
    APP_ENV: 'test',
    LOG_LEVEL: 'warn',
    PORT: String(PORT),
    DATABASE_URL: process.env.DATABASE_URL,
    AUTH_DATABASE_URL: process.env.AUTH_DATABASE_URL,
    AUTH_SECRET: 'e2e-history-secret-0123456789abcdefghijklmnopq',
    AUTH_RATE_LIMIT_PER_IP: '10000',
    EVIDENCE_DIR: evidenceDir,
  });
  await waitFor(httpOk(`${API}/health/live`), 'API');
});
afterAll(async () => {
  expect(await api.stop()).toBe(0);
  await owner.$disconnect();
  const { rm } = await import('node:fs/promises');
  await rm(evidenceDir, { recursive: true, force: true });
});

async function freshTenant(): Promise<string> {
  const t = randomUUID();
  await seedSampleData(owner, t, `e2e-history-${t.slice(0, 8)}`, { passwordHash: await runPasswordHash() });
  return t;
}

const run = (tenant: string, intercept?: (api: PrudentApi, person: SampleUserKey) => PrudentApi) =>
  writeSampleHistory({
    apiUrl: API,
    password: RUN_PASSWORD,
    emailDomain: sampleEmailDomain(tenant),
    ...(intercept ? { intercept } : {}),
  });

const down = () => Promise.reject(new Error('the API went away'));

/**
 * Every row the history writes, as `table:state count`, so two states compare as one value. Not the
 * adverse-price alert: the history writes no prices, and whether the rule finds one depends on the
 * market observations the worker has stored in this database (they are not per tenant).
 */
async function census(tenant: string): Promise<Record<string, number>> {
  const rows = await owner.$queryRaw<{ k: string; n: bigint }[]>`
    SELECT 'report:' || status AS k, count(*) AS n FROM monitoring_reports WHERE tenant_id = ${tenant}::uuid GROUP BY status
    UNION ALL SELECT 'evidence', count(*) FROM monitoring_evidence WHERE tenant_id = ${tenant}::uuid
    UNION ALL SELECT 'return', count(*) FROM monitoring_report_returns WHERE tenant_id = ${tenant}::uuid
    UNION ALL SELECT 'alert:' || rule || ':' || status, count(*) FROM risk_alerts
               WHERE tenant_id = ${tenant}::uuid AND rule <> 'adverse_price' GROUP BY rule, status
    UNION ALL SELECT 'recommendation:' || status, count(*) FROM recommendations WHERE tenant_id = ${tenant}::uuid GROUP BY status
    UNION ALL SELECT 'responded', count(*) FROM recommendations WHERE tenant_id = ${tenant}::uuid AND investee_response IS NOT NULL
    UNION ALL SELECT 'milestone:' || kind, count(*) FROM milestones WHERE tenant_id = ${tenant}::uuid GROUP BY kind
    UNION ALL SELECT 'achieved', count(*) FROM milestones WHERE tenant_id = ${tenant}::uuid AND achieved_at IS NOT NULL`;
  return Object.fromEntries(rows.filter((r) => r.n > 0n).map((r) => [r.k, Number(r.n)]));
}

/** What the full history is: one of each state a reviewer should be able to open. */
const COMPLETE = {
  'report:draft': 1,
  'report:submitted': 1,
  'report:published': 4,
  'report:superseded': 1,
  evidence: 7,
  return: 1,
  'alert:procurement_shortfall:acknowledged': 1,
  'alert:manual:open': 1,
  'alert:milestone_overdue:open': 1,
  'recommendation:open': 2,
  'recommendation:done': 1,
  'recommendation:withdrawn': 1,
  responded: 1,
  'milestone:procurement': 1,
  'milestone:repayment': 1,
  'milestone:activity': 2,
  achieved: 1,
};

async function auditIntact(tenant: string) {
  const anon = createPrudentApi(createPrudentClient({ baseUrl: API, getAccessToken: () => undefined }));
  const session = await anon.auth.signIn({
    email: sampleUserEmail(tenant, 'prudent-admin'),
    password: RUN_PASSWORD,
  });
  const admin = createPrudentApi(createPrudentClient({ baseUrl: API, getAccessToken: () => session.token }));
  return (await admin.audit.verify()).intact;
}

describe('the sample history, written through the API', () => {
  it('writes every state once, and a second run writes nothing', async () => {
    const t = await freshTenant();
    const first = await run(t);
    expect(Object.values(first.writes).every((n) => n > 0)).toBe(true);
    expect(await census(t)).toEqual(COMPLETE);
    // The assessment's §5 and A2, as the demo shows them: Alpha's November report verifies 80 t of 100 t,
    // a 20 % shortfall against a 10 % threshold, so the alert publication raised is graded high.
    const shortfall = await owner.$queryRaw<
      { severity: string; verified: string; deviation: number; threshold: number }[]
    >`
      SELECT a.severity, o.verified_volume::text AS verified, o.deviation_bps AS deviation, o.threshold_bps AS threshold
        FROM risk_alerts a JOIN risk_alert_observations o ON o.alert_id = a.id
       WHERE a.tenant_id = ${t}::uuid AND a.rule = 'procurement_shortfall'
       ORDER BY o.observed_at`;
    expect(shortfall).toEqual([{ severity: 'high', verified: '80.000', deviation: 2000, threshold: 1000 }]);

    const second = await run(t);
    expect(second.writes).toEqual({
      'TX-ALPHA-SESAME': 0,
      'TX-HORIZON-SOYBEANS': 0,
      'TX-MERIDIAN-LITHIUM': 0,
    });
    expect(await census(t)).toEqual(COMPLETE);
    expect(await auditIntact(t)).toBe(true);
  });

  it('finishes a history it finds half-written, using what is there', async () => {
    const t = await freshTenant();
    // A run that stopped after its first write: Alpha's October report drafted, nothing else.
    const anon = createPrudentApi(createPrudentClient({ baseUrl: API, getAccessToken: () => undefined }));
    const { token } = await anon.auth.signIn({
      email: sampleUserEmail(t, 'prudent-analyst'),
      password: RUN_PASSWORD,
    });
    const analyst = createPrudentApi(createPrudentClient({ baseUrl: API, getAccessToken: () => token }));
    const stopped = await analyst.reports.draft(sampleTransactionId(t, 'TX-ALPHA-SESAME'), {
      periodStart: '2026-10-01',
      periodEnd: '2026-10-31',
      visitDates: ['2026-10-28'],
      siteLocation: 'Alpha warehouse, Kano',
      summary: 'Drafted by a run that stopped.',
      verifiedVolume: '96',
      findings: [],
    });

    await run(t);
    expect(await census(t)).toEqual(COMPLETE);
    // The draft it found is the one it carried to publication, not a second October report.
    const october = await owner.monitoringReport.findMany({
      where: {
        tenantId: t,
        transactionId: sampleTransactionId(t, 'TX-ALPHA-SESAME'),
        periodStart: new Date('2026-10-01'),
      },
    });
    expect(october.map((r) => [r.id, r.status])).toEqual([[stopped.id, 'published']]);
    expect(await auditIntact(t)).toBe(true);
  });

  it('runs the rules on a run that has nothing to write, after one that failed just before them', async () => {
    const t = await freshTenant();
    await expect(
      run(t, (api, person) =>
        person === 'prudent-admin' ? { ...api, alerts: { ...api.alerts, evaluate: down } } : api,
      ),
    ).rejects.toThrow('the API went away');
    expect((await census(t))['alert:milestone_overdue:open']).toBeUndefined();

    const second = await run(t);
    expect(Object.values(second.writes).every((n) => n === 0)).toBe(true);
    expect(await census(t)).toEqual(COMPLETE);
  });

  it('makes the change the verifier asked for, after a run that stopped right after the return', async () => {
    const t = await freshTenant();
    await expect(
      run(t, (api, person) =>
        person === 'prudent-analyst' ? { ...api, reports: { ...api.reports, update: down } } : api,
      ),
    ).rejects.toThrow('the API went away');

    await run(t);
    expect(await census(t)).toEqual(COMPLETE);
    const november = await owner.monitoringReport.findFirstOrThrow({
      where: {
        tenantId: t,
        transactionId: sampleTransactionId(t, 'TX-ALPHA-SESAME'),
        periodStart: new Date('2026-11-01'),
      },
    });
    expect(november.status).toBe('published');
    expect(november.summary).toContain('no warehouse receipt exists');
  });
});
