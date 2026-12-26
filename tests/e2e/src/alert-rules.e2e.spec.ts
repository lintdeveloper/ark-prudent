import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  AlertEvaluationSchema,
  type RiskAlert,
  RiskAlertSchema,
  TransactionMarketSchema,
} from '@ark-prudent/contracts';
import {
  type SampleUserKey,
  createDatabaseClient,
  sampleTransactionId,
  seedSampleData,
} from '@ark-prudent/database';
import { REPO_ROOT, type Started, httpOk, startProcess, waitFor } from './processes';
import { apiClient, runPasswordHash } from './session';

/**
 * Alerts from more than a published report (ADR-032): Prudent raises one by hand; the scheduled
 * rules raise, follow and clear one for an overdue milestone and for a market price below the
 * projection. Asserted on the alerts and their rows, not on response codes alone.
 */
const PORT = 3208;
const SWEEP_PORT = 3209;
const API = `http://127.0.0.1:${PORT}`;
const owner = createDatabaseClient({
  connectionString: process.env.MIGRATION_DATABASE_URL!,
  applicationName: 'e2e-owner',
});
const T = randomUUID();
const T2 = randomUUID();
let api: Started;
let sweeping: Started | null = null;
const client = apiClient(API);
const call = (key: SampleUserKey, path: string, init: RequestInit = {}, tenant = T, c = client) =>
  c.as(tenant, key, path, init);
const send = (method: string, key: SampleUserKey, path: string, body?: unknown) =>
  call(key, path, { method, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
const HORIZON = () => sampleTransactionId(T, 'TX-HORIZON-SOYBEANS');
const ALPHA = () => sampleTransactionId(T, 'TX-ALPHA-SESAME');

const alerts = async (key: SampleUserKey, query = '', tenant = T, c = client) => {
  const res = await call(key, `/v1/alerts${query}`, {}, tenant, c);
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return res.items.map((i) => RiskAlertSchema.parse(i));
};
const evaluate = async () => {
  const res = await send('POST', 'prudent-admin', '/v1/alerts/evaluate');
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return AlertEvaluationSchema.parse(res.body);
};
/** The alert rows of one rule — on one transaction, if named — straight from the table. */
const rows = (tenant: string, rule: string, transactionId?: string) =>
  owner.$queryRaw<{ status: string; severity: string }[]>`
    SELECT status, severity FROM risk_alerts
     WHERE tenant_id = ${tenant}::uuid AND rule = ${rule}
       AND (${transactionId ?? null}::uuid IS NULL OR transaction_id = ${transactionId ?? null}::uuid)
     ORDER BY raised_at`;
const auditTypes = async (alertId: string) =>
  (
    await owner.$queryRaw<{ type: string }[]>`
      SELECT event_type AS type FROM audit_events WHERE payload->>'alertId' = ${alertId} ORDER BY seq`
  ).map((r) => r.type);
const amend = async (transactionId: string, changes: Record<string, unknown>) => {
  const res = await send('POST', 'prudent-admin', `/v1/transactions/${transactionId}/amendments`, {
    kind: 'correction',
    reason: 'Re-keyed from the signed term sheet.',
    changes,
  });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
};

beforeAll(async () => {
  // Real recorded prices into empty series (the worker's own loader), as the market suite does.
  execFileSync(process.execPath, ['apps/prudent-worker/dist/market/load-snapshots.js'], {
    cwd: REPO_ROOT,
    env: { PATH: process.env.PATH, DATABASE_URL: process.env.WORKER_DATABASE_URL },
    stdio: 'pipe',
  });
  const passwordHash = await runPasswordHash();
  await seedSampleData(owner, T, `e2e-alert-rules-${T.slice(0, 8)}`, { passwordHash });
  await seedSampleData(owner, T2, `e2e-alert-sweep-${T2.slice(0, 8)}`, { passwordHash });
  api = startProcess('apps/prudent-platform/dist/main.js', {
    APP_ENV: 'test',
    LOG_LEVEL: 'warn',
    PORT: String(PORT),
    DATABASE_URL: process.env.DATABASE_URL,
    AUTH_DATABASE_URL: process.env.AUTH_DATABASE_URL,
    AUTH_SECRET: 'e2e-alert-rules-secret-0123456789abcdefghijklm',
    AUTH_RATE_LIMIT_PER_IP: '10000',
    ALERT_SWEEP_INTERVAL_SECONDS: '0',
  });
  await waitFor(httpOk(`${API}/health/live`), 'API');
});
afterAll(async () => {
  expect(await api.stop()).toBe(0);
  if (sweeping) expect(await sweeping.stop()).toBe(0);
  await owner.$disconnect();
});

describe('a manual alert', () => {
  let raised: RiskAlert;

  it("is raised by Prudent's operators from what they saw, and read by both parties", async () => {
    const res = await send('POST', 'prudent-analyst', `/v1/transactions/${HORIZON()}/alerts`, {
      title: 'Warehouse roof damaged',
      detail: 'Rain damage over bay 3 seen on the 20 December visit; stock moved, count unaffected.',
      severity: 'high',
    });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    raised = RiskAlertSchema.parse(res.body);
    expect(raised).toMatchObject({
      rule: 'manual',
      status: 'open',
      severity: 'high',
      title: 'Warehouse roof damaged',
      thresholdBps: null,
      latest: null,
      observations: [],
      market: null,
      milestone: null,
      raisedBy: { name: expect.any(String) as unknown },
      cleared: null,
    });
    for (const key of ['investor-a', 'horizon-user'] as const)
      expect((await alerts(key)).map((a) => a.id)).toContain(raised.id);
    expect((await alerts('investor-b')).map((a) => a.id)).not.toContain(raised.id);
    expect(await auditTypes(raised.id)).toEqual(['alert.raised']);
  });

  it('is refused to anyone but an operator, blank, or on a transaction the caller cannot see', async () => {
    const body = { title: 'x', detail: 'y', severity: 'medium' };
    for (const key of ['prudent-verifier', 'investor-a', 'horizon-user'] as const)
      expect((await send('POST', key, `/v1/transactions/${HORIZON()}/alerts`, body)).status).toBe(403);
    const blank = await send('POST', 'prudent-analyst', `/v1/transactions/${HORIZON()}/alerts`, {
      ...body,
      detail: '   ',
    });
    expect(blank.status).toBe(400);
    expect(
      (await send('POST', 'prudent-analyst', `/v1/transactions/${randomUUID()}/alerts`, body)).status,
    ).toBe(404);
  });

  it('is never cleared by the rules; a person resolves it', async () => {
    await evaluate();
    expect((await alerts('prudent-admin', '?rule=manual'))[0]).toMatchObject({
      id: raised.id,
      status: 'open',
    });
    const res = await send('POST', 'prudent-admin', `/v1/alerts/${raised.id}/resolve`, {
      reason: 'Roof repaired; verified on the follow-up visit.',
    });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(await rows(T, 'manual')).toEqual([{ status: 'resolved', severity: 'high' }]);
  });
});

describe('an overdue milestone', () => {
  let milestoneId: string;
  let alertId: string;

  it('raises one alert on evaluation, and evaluating again changes nothing', async () => {
    const res = await send('POST', 'prudent-analyst', `/v1/transactions/${HORIZON()}/milestones`, {
      kind: 'activity',
      title: 'Warehouse receipts lodged',
      dueDate: '2026-11-01',
    });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    milestoneId = (res.body as { id: string }).id;

    const first = await evaluate();
    expect(first.raised).toBeGreaterThanOrEqual(1);
    const [alert] = await alerts('investor-a', '?rule=milestone_overdue');
    expect(alert).toMatchObject({
      transactionId: HORIZON(),
      status: 'open',
      severity: 'medium',
      thresholdBps: null,
      title: 'Milestone overdue: Warehouse receipts lodged',
      milestone: { id: milestoneId, kind: 'activity', dueDate: '2026-11-01' },
    });
    expect(alert!.milestone!.daysOverdue).toBeGreaterThan(0);
    alertId = alert!.id;

    await evaluate();
    await evaluate();
    expect(await rows(T, 'milestone_overdue')).toEqual([{ status: 'open', severity: 'medium' }]);
    expect(await auditTypes(alertId)).toEqual(['alert.raised']);
  });

  it('clears when the date is revised into the future, and reopens when it is brought back', async () => {
    const later = await send('PATCH', 'prudent-analyst', `/v1/milestones/${milestoneId}`, {
      dueDate: '2027-03-01',
      reason: 'Agreed extension.',
    });
    expect(later.status, JSON.stringify(later.body)).toBe(200);
    expect((await evaluate()).cleared).toBe(1);
    expect((await alerts('prudent-admin', `?rule=milestone_overdue`))[0]).toMatchObject({
      id: alertId,
      status: 'cleared',
      cleared: { report: null },
    });

    const back = await send('PATCH', 'prudent-analyst', `/v1/milestones/${milestoneId}`, {
      dueDate: '2026-11-15',
      reason: 'Extension withdrawn.',
    });
    expect(back.status).toBe(200);
    expect((await evaluate()).observed).toBe(1);
    expect(await rows(T, 'milestone_overdue')).toEqual([{ status: 'open', severity: 'medium' }]);
    expect(await auditTypes(alertId)).toEqual(['alert.raised', 'alert.cleared', 'alert.reopened']);
  });

  it('clears when the milestone is cancelled, and a resolved alert is never reopened by it', async () => {
    const res = await send('POST', 'prudent-analyst', `/v1/milestones/${milestoneId}/cancel`, {
      reason: 'Replaced by the collateral manager’s certificate.',
    });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect((await evaluate()).cleared).toBe(1);
    expect(
      (
        await send('POST', 'prudent-admin', `/v1/alerts/${alertId}/resolve`, {
          reason: 'Cancelled by agreement.',
        })
      ).status,
    ).toBe(200);
    await evaluate();
    expect(await rows(T, 'milestone_overdue')).toEqual([{ status: 'resolved', severity: 'medium' }]);
  });

  it('is high for a repayment overdue', async () => {
    const res = await send('POST', 'prudent-analyst', `/v1/transactions/${HORIZON()}/milestones`, {
      kind: 'repayment',
      title: 'First instalment',
      dueDate: '2026-11-30',
      targetAmount: '100000000',
    });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    await evaluate();
    const open = (await alerts('prudent-admin', '?rule=milestone_overdue&status=open')).filter(
      (a) => a.milestone?.kind === 'repayment',
    );
    expect(open).toHaveLength(1);
    expect(open[0]!.severity).toBe('high');
  });
});

describe('an adverse market price', () => {
  it('never comes from a simulated price, however far below the projection', async () => {
    await amend(ALPHA(), { projectedSalePrice: '999900000000' });
    await evaluate();
    expect(
      (await alerts('prudent-admin', '?rule=adverse_price')).filter((a) => a.transactionId === ALPHA()),
    ).toEqual([]);
  });

  it('is raised when the current price falls more than the threshold below the projection, and clears when it is back', async () => {
    const res = await call('prudent-admin', `/v1/transactions/${HORIZON()}/market`);
    expect(res.status).toBe(200);
    const m = TransactionMarketSchema.parse(res.body);
    const judged =
      m.price !== null && m.price.origin !== 'simulated' && m.price.freshness.status === 'current';
    if (!judged) {
      // The recorded IMF price has aged past its cadence: the rule must say so and touch nothing.
      expect((await evaluate()).priceUnjudged).toBeGreaterThanOrEqual(1);
      expect(
        (await alerts('prudent-admin', '?rule=adverse_price')).filter((a) => a.transactionId === HORIZON()),
      ).toEqual([]);
      return;
    }
    const perUnit = BigInt(m.price!.perUnit);
    // A projection 25% above today's price: the price is 20% below it, twice the 10% threshold.
    const projected = (perUnit * 125n + 99n) / 100n; // rounded up: the fall is at least 20%
    await amend(HORIZON(), { projectedSalePrice: projected.toString() });
    expect((await evaluate()).raised).toBe(1);
    const [alert] = (await alerts('investor-a', '?rule=adverse_price')).filter(
      (a) => a.transactionId === HORIZON(),
    );
    expect(alert).toMatchObject({
      status: 'open',
      severity: 'high',
      thresholdBps: 1000,
      market: {
        perUnit: perUnit.toString(),
        projectedSalePrice: projected.toString(),
        origin: m.price!.origin,
        seriesCode: m.price!.source.seriesCode,
      },
    });
    expect(alert!.market!.priceVsProjectedBps).toBeLessThan(-1000);
    expect(await evaluate()).toMatchObject({ raised: 0, observed: 0, cleared: 0 });

    // Widening the threshold to 30% puts the same price back within it.
    await amend(HORIZON(), { deviationThresholdBps: 3000 });
    expect((await evaluate()).cleared).toBe(1);
    expect(await rows(T, 'adverse_price', HORIZON())).toEqual([{ status: 'cleared', severity: 'high' }]);
    expect(await auditTypes(alert!.id)).toEqual(['alert.raised', 'alert.cleared']);
  });
});

describe('evaluation', () => {
  it('leaves a closed transaction alone, and refuses a manual alert on one', async () => {
    // Closed the real way (ADR-033): its remaining principal repaid, then closed by an administrator.
    const meridian = sampleTransactionId(T, 'TX-MERIDIAN-LITHIUM');
    await evaluate();
    const before = await rows(T, 'adverse_price', meridian);
    const paid = await send('POST', 'prudent-admin', `/v1/transactions/${meridian}/repayments`, {
      amount: '5000000000',
      receivedOn: '2026-12-24',
      reference: 'RCPT-MERIDIAN-FINAL',
    });
    expect(paid.status, JSON.stringify(paid.body)).toBe(201);
    const closed = await send('POST', 'prudent-admin', `/v1/transactions/${meridian}/close`, {
      reason: 'Repaid in full',
    });
    expect(closed.status, JSON.stringify(closed.body)).toBe(200);
    await amend(HORIZON(), { deviationThresholdBps: 1000 }); // something to evaluate elsewhere
    await evaluate();
    expect(await rows(T, 'adverse_price', meridian)).toEqual(before);
    // Nothing new is recorded under it, so no milestone can come due on it either.
    const milestone = await send('POST', 'prudent-analyst', `/v1/transactions/${meridian}/milestones`, {
      kind: 'activity',
      title: 'Offtake contract',
      dueDate: '2026-10-01',
    });
    expect(milestone.status).toBe(409);
    expect((milestone.body as { code: string }).code).toBe('transaction_closed');
    await evaluate();
    expect(
      (await alerts('prudent-admin', '?rule=milestone_overdue')).filter((a) => a.transactionId === meridian),
    ).toEqual([]);
    const res = await send('POST', 'prudent-analyst', `/v1/transactions/${meridian}/alerts`, {
      title: 'Late offtake payment',
      detail: 'Buyer has not paid.',
      severity: 'high',
    });
    expect(res.status).toBe(409);
    expect((res.body as { code: string }).code).toBe('transaction_closed');
  });

  it('never waits on a transaction another write holds: it skips it until the next run (review fix)', async () => {
    // A publication on Horizon holds its alert lock while it appends to the audit chain; an
    // evaluation that waited here could complete a deadlock with it.
    await owner.$transaction(
      async (tx) => {
        await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${`risk_alert:${HORIZON()}`}))::text AS locked`;
        const started = Date.now();
        const r = await evaluate();
        expect(Date.now() - started).toBeLessThan(5_000);
        expect(r).toMatchObject({ skipped: 1, failed: 0 });
      },
      { timeout: 20_000 },
    );
    expect(await evaluate()).toMatchObject({ skipped: 0, failed: 0 });
  });

  it('is run on request by an administrator only', async () => {
    for (const key of ['prudent-analyst', 'prudent-verifier', 'investor-a', 'horizon-user'] as const)
      expect((await send('POST', key, '/v1/alerts/evaluate')).status).toBe(403);
  });

  it('runs on its own schedule for every tenant', { timeout: 600_000 }, async () => {
    const res = await owner.$executeRaw`
      INSERT INTO milestones (id, tenant_id, transaction_id, kind, title, due_date, status, created_by_user_id)
      SELECT ${randomUUID()}::uuid, t.tenant_id, t.id, 'activity', 'Insurance certificate', '2026-11-20', 'open', u.id
        FROM transactions t, users u
       WHERE t.id = ${sampleTransactionId(T2, 'TX-MERIDIAN-LITHIUM')}::uuid AND u.tenant_id = t.tenant_id LIMIT 1`;
    expect(res).toBe(1);
    sweeping = startProcess('apps/prudent-platform/dist/main.js', {
      APP_ENV: 'test',
      LOG_LEVEL: 'warn',
      PORT: String(SWEEP_PORT),
      DATABASE_URL: process.env.DATABASE_URL,
      AUTH_DATABASE_URL: process.env.AUTH_DATABASE_URL,
      AUTH_SECRET: 'e2e-alert-sweep-secret-0123456789abcdefghijklm',
      AUTH_RATE_LIMIT_PER_IP: '10000',
      ALERT_SWEEP_INTERVAL_SECONDS: '1',
    });
    await waitFor(httpOk(`http://127.0.0.1:${SWEEP_PORT}/health/live`), 'sweeping API');
    let found: { status: string; severity: string }[] = [];
    // A pass covers every tenant in the database, and a long-lived local test database holds
    // thousands (measured: 3,064 tenants in 114 s, about 37 ms each). A fixed 60 s wait failed
    // there while the sweep itself was fine, so the wait scales with the tenant count.
    const [count] = await owner.$queryRaw<{ n: bigint }[]>`SELECT count(*) AS n FROM tenants`;
    const deadline = Date.now() + Math.max(60_000, Number(count!.n) * 80);
    while (Date.now() < deadline && found.length === 0) {
      await new Promise((r) => setTimeout(r, 250));
      found = await rows(T2, 'milestone_overdue');
    }
    expect(found).toEqual([{ status: 'open', severity: 'medium' }]);
  });
});
