import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { RecommendationSchema, RiskAlertSchema, TransactionSchema } from '@ark-prudent/contracts';
import {
  type SampleUserKey,
  createDatabaseClient,
  sampleTransactionId,
  seedSampleData,
} from '@ark-prudent/database';
import { type Started, httpOk, startProcess, waitFor } from './processes';
import { apiClient, fieldCodes, runPasswordHash } from './session';

/**
 * Risk alerts and recommendations end to end (ADR-027): the built API as a process, real sign-in,
 * HTTP only, effects read back through the API and the audit trail.
 *
 * The scenario is a HISTORY, because the defects live between steps: Alpha's 80 t of 100 t raises a
 * high alert (A2); a better count of 85 t keeps the same alert at medium; 95 t clears it but does
 * not resolve it; Prudent resolves it with a reason; a later 75 t raises a NEW alert.
 */
const PORT = 3199;
const API = `http://127.0.0.1:${PORT}`;
const owner = createDatabaseClient({
  connectionString: process.env.MIGRATION_DATABASE_URL!,
  applicationName: 'e2e-owner',
});
const T1 = randomUUID();
let api: Started;
let evidenceDir: string;
const client = apiClient(API);

const call = (key: SampleUserKey, path: string, init: RequestInit = {}) => client.as(T1, key, path, init);
const post = (key: SampleUserKey, path: string, body?: unknown) =>
  call(key, path, { method: 'POST', ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
const ALPHA = () => sampleTransactionId(T1, 'TX-ALPHA-SESAME');
const HORIZON = () => sampleTransactionId(T1, 'TX-HORIZON-SOYBEANS');

const content = (verifiedVolume: string | null, period = { start: '2026-12-01', end: '2026-12-20' }) => ({
  periodStart: period.start,
  periodEnd: period.end,
  visitDates: ['2026-12-18'],
  siteLocation: 'Dawanau grain market warehouse, Kano',
  summary: `Counted ${verifiedVolume ?? 'nothing'} against 100 t expected.`,
  ...(verifiedVolume === null ? {} : { verifiedVolume }),
});
async function drafted(verifiedVolume: string | null, transaction = ALPHA()) {
  const res = await post(
    'prudent-analyst',
    `/v1/transactions/${transaction}/reports`,
    content(verifiedVolume),
  );
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body.id as string;
}
async function submitted(verifiedVolume: string | null, transaction = ALPHA()) {
  const id = await drafted(verifiedVolume, transaction);
  expect((await post('prudent-analyst', `/v1/reports/${id}/submit`)).status).toBe(200);
  return id;
}
async function publish(id: string) {
  const res = await post('prudent-verifier', `/v1/reports/${id}/publish`, { issuesFound: true });
  expect(res.status, JSON.stringify(res.body)).toBe(200);
}
const published = async (v: string | null, transaction = ALPHA()) => {
  const id = await submitted(v, transaction);
  await publish(id);
  return id;
};
const alertsOn = async (key: SampleUserKey, transaction = ALPHA()) => {
  const res = await call(key, `/v1/transactions/${transaction}/alerts`);
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return res.items.map((i) => RiskAlertSchema.parse(i));
};
const transaction = async (key: SampleUserKey) =>
  TransactionSchema.parse((await call(key, `/v1/transactions/${ALPHA()}`)).body);
const auditCount = async (eventType: string) =>
  Number(
    (
      await owner.$queryRaw<{ n: bigint }[]>`
        SELECT count(*) AS n FROM audit_events WHERE tenant_id = ${T1}::uuid AND event_type = ${eventType}`
    )[0]!.n,
  );

beforeAll(async () => {
  const passwordHash = await runPasswordHash();
  await seedSampleData(owner, T1, `e2e-alerts-${T1.slice(0, 8)}`, { passwordHash });
  const { mkdtemp } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  evidenceDir = await mkdtemp(join(tmpdir(), 'e2e-alerts-'));
  api = startProcess('apps/prudent-platform/dist/main.js', {
    APP_ENV: 'test',
    LOG_LEVEL: 'warn',
    PORT: String(PORT),
    DATABASE_URL: process.env.DATABASE_URL,
    AUTH_DATABASE_URL: process.env.AUTH_DATABASE_URL,
    AUTH_SECRET: 'e2e-alerts-secret-0123456789abcdefghijklmnopqrs',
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

let firstAlertId: string;

describe("Alpha's procurement shortfall, report by report", () => {
  it('a draft and a submitted report change nothing anyone outside Prudent sees (A3)', async () => {
    await submitted('80');
    expect(await alertsOn('prudent-admin')).toEqual([]);
    expect(await alertsOn('investor-a')).toEqual([]);
    expect((await transaction('investor-a')).verified).toBeNull();
    // Prudent can READ the draft, but its figure is not a verified one until published.
    expect((await transaction('prudent-admin')).verified).toBeNull();
  });

  it('publishing 80 t of 100 t raises a HIGH procurement-shortfall alert, seen by both parties (A2)', async () => {
    const reportId = await published('80');
    const [alert, ...rest] = await alertsOn('investor-a');
    expect(rest).toEqual([]);
    expect(alert).toMatchObject({
      rule: 'procurement_shortfall',
      status: 'open',
      severity: 'high',
      thresholdBps: 1000,
      unit: 'tonne',
      latest: { deviationBps: 2000, expectedVolume: '100.000', verifiedVolume: '80.000', severity: 'high' },
    });
    expect(alert!.latest!.report.id).toBe(reportId);
    firstAlertId = alert!.id;
    expect((await alertsOn('alpha-user')).map((a) => a.id)).toEqual([firstAlertId]);
    // The verified figure now moves on both the investor's and the investee's view.
    expect((await transaction('investor-a')).verified).toMatchObject({
      verifiedVolume: '80.000',
      shortfallBps: 2000,
    });
    expect((await transaction('alpha-user')).verified?.report.id).toBe(reportId);
    expect(await auditCount('alert.raised')).toBe(1);
  });

  it("is invisible to anyone who is not party to Alpha's transaction (A4, A5)", async () => {
    expect((await call('investor-b', `/v1/transactions/${ALPHA()}/alerts`)).status).toBe(404);
    expect((await call('investor-b', `/v1/alerts/${firstAlertId}`)).status).toBe(404);
    expect((await call('investor-b', '/v1/alerts')).items).toEqual([]);
    expect((await call('horizon-user', `/v1/alerts/${firstAlertId}`)).status).toBe(404);
    expect((await call('investor-a', '/v1/alerts')).items.map((i) => i.id)).toEqual([firstAlertId]);
  });

  it('is acknowledged by Prudent staff only, once', async () => {
    expect((await post('investor-a', `/v1/alerts/${firstAlertId}/acknowledge`, {})).status).toBe(403);
    expect((await post('alpha-user', `/v1/alerts/${firstAlertId}/acknowledge`, {})).status).toBe(403);
    const ack = await post('prudent-verifier', `/v1/alerts/${firstAlertId}/acknowledge`, {
      note: 'Called Alpha; second-site stock to be counted.',
    });
    expect(ack.status, JSON.stringify(ack.body)).toBe(200);
    expect(RiskAlertSchema.parse(ack.body)).toMatchObject({
      status: 'acknowledged',
      acknowledged: { note: 'Called Alpha; second-site stock to be counted.' },
    });
    const again = await post('prudent-admin', `/v1/alerts/${firstAlertId}/acknowledge`, {});
    expect([again.status, again.body.code]).toEqual([409, 'alert_not_open']);
  });

  it('follows a better but still short count on the SAME alert, now medium, keeping both readings', async () => {
    await published('85');
    const [alert, ...rest] = await alertsOn('prudent-admin');
    expect(rest).toEqual([]);
    expect(alert).toMatchObject({ id: firstAlertId, status: 'acknowledged', severity: 'medium' });
    expect(alert!.observations.map((o) => [o.deviationBps, o.severity])).toEqual([
      [2000, 'high'],
      [1500, 'medium'],
    ]);
  });

  it('a report with no verified volume says nothing about procurement and changes nothing', async () => {
    await published(null);
    const [alert] = await alertsOn('prudent-admin');
    expect(alert!.observations).toHaveLength(2);
    expect((await transaction('investor-a')).verified?.verifiedVolume).toBe('85.000');
  });

  it('is CLEARED, not resolved, when a published count is back within the threshold', async () => {
    const reportId = await published('95');
    const [alert] = await alertsOn('investor-a');
    expect(alert).toMatchObject({
      id: firstAlertId,
      status: 'cleared',
      resolved: null,
      latest: { severity: null },
    });
    expect(alert!.cleared?.report?.id).toBe(reportId);
  });

  it('stays cleared, and keeps publishing, when the next count is also within the threshold', async () => {
    await published('96');
    const [alert] = await alertsOn('prudent-admin');
    expect(alert).toMatchObject({
      id: firstAlertId,
      status: 'cleared',
      latest: { verifiedVolume: '96.000' },
    });
    expect(alert!.observations).toHaveLength(4);
  });

  it('is resolved by Prudent with a reason, once; the investor cannot resolve it', async () => {
    expect((await post('investor-a', `/v1/alerts/${firstAlertId}/resolve`, { reason: 'fine' })).status).toBe(
      403,
    );
    const blank = await post('prudent-admin', `/v1/alerts/${firstAlertId}/resolve`, { reason: '   ' });
    expect([blank.status, fieldCodes(blank)]).toEqual([400, [['reason', 'too_short']]]);
    const res = await post('prudent-admin', `/v1/alerts/${firstAlertId}/resolve`, {
      reason: 'Remaining stock seen at the second warehouse on 22 December.',
    });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(RiskAlertSchema.parse(res.body)).toMatchObject({ status: 'resolved', cleared: null });
    const again = await post('prudent-admin', `/v1/alerts/${firstAlertId}/resolve`, { reason: 'again' });
    expect([again.status, again.body.code]).toEqual([409, 'alert_already_resolved']);
  });

  it('a later breach raises a NEW alert and leaves the resolved one as it was', async () => {
    await published('75');
    const alerts = await alertsOn('prudent-admin');
    expect(alerts.map((a) => [a.status, a.severity])).toEqual([
      ['open', 'high'],
      ['resolved', 'medium'],
    ]);
    expect(alerts[0]!.id).not.toBe(firstAlertId);
    expect(alerts[1]!.observations).toHaveLength(4);
    expect(await auditCount('alert.raised')).toBe(2);
    expect(await auditCount('alert.resolved')).toBe(1);
  });

  // Today the tenant's audit-chain lock already serialises publishes, so this cannot isolate the
  // advisory lock in EvaluatePublishedReportHandler; it proves the outcome. The partial unique index that refuses a
  // second unresolved alert is proven by the integration suite.
  it('two reports published at the same moment on one transaction raise ONE alert', async () => {
    const [a, b] = [await submitted('70', HORIZON()), await submitted('60', HORIZON())];
    await Promise.all([publish(a), publish(b)]);
    const alerts = await alertsOn('prudent-admin', HORIZON());
    expect(alerts).toHaveLength(1);
    expect(alerts[0]!.observations).toHaveLength(2);
  });
});

describe('an amendment of an OLDER period moves neither the alert nor the verified figure', () => {
  it('follows the latest period, not the latest publication', async () => {
    const MERIDIAN = sampleTransactionId(T1, 'TX-MERIDIAN-LITHIUM'); // 20 t expected, 10%
    const NOV = { start: '2026-11-01', end: '2026-11-20' };
    const DEC = { start: '2026-12-01', end: '2026-12-20' };
    const publishAs = async (body: object) => {
      const res = await post('prudent-analyst', `/v1/transactions/${MERIDIAN}/reports`, body);
      expect(res.status, JSON.stringify(res.body)).toBe(201);
      const id = res.body.id as string;
      expect((await post('prudent-analyst', `/v1/reports/${id}/submit`)).status).toBe(200);
      await publish(id);
      return id;
    };
    const nov = await publishAs(content('20', NOV));
    const dec = await publishAs(content('14', DEC)); // 30% short: high
    const before = await alertsOn('prudent-admin', MERIDIAN);
    expect(before.map((a) => [a.status, a.observations.length])).toEqual([['open', 1]]);

    // November is corrected; December, the current position, is still 30% short.
    await publishAs({ ...content('19', NOV), supersedesReportId: nov, amendmentReason: 'Recount of bay 2.' });
    const after = await alertsOn('prudent-admin', MERIDIAN);
    expect(after.map((a) => [a.id, a.status, a.observations.length])).toEqual([[before[0]!.id, 'open', 1]]);
    const tx = TransactionSchema.parse((await call('prudent-admin', `/v1/transactions/${MERIDIAN}`)).body);
    expect(tx.verified).toMatchObject({ verifiedVolume: '14.000', shortfallBps: 3000, report: { id: dec } });
  });
});

describe('recommendations on Alpha (A10)', () => {
  let alertId: string;
  let id: string;

  it('are recorded by a Prudent operator, linked to the alert, and need a due date for the investee', async () => {
    alertId = (await alertsOn('prudent-admin')).find((a) => a.status === 'open')!.id;
    const body = {
      title: 'Close the procurement gap',
      action: 'Procure the remaining 25 t and share the warehouse receipts.',
      priority: 'high',
      responsibleParty: 'investee',
      dueDate: '2027-01-15',
      alertId,
    };
    const { dueDate: _d, ...noDue } = body;
    const missing = await post('prudent-analyst', `/v1/transactions/${ALPHA()}/recommendations`, noDue);
    expect([missing.status, fieldCodes(missing)]).toEqual([400, [['dueDate', 'invalid_value']]]);
    expect((await post('prudent-verifier', `/v1/transactions/${ALPHA()}/recommendations`, body)).status).toBe(
      403,
    );
    expect((await post('investor-a', `/v1/transactions/${ALPHA()}/recommendations`, body)).status).toBe(403);
    const wrongAlert = await post('prudent-analyst', `/v1/transactions/${HORIZON()}/recommendations`, body);
    expect([wrongAlert.status, fieldCodes(wrongAlert)]).toEqual([400, [['alertId', 'invalid_value']]]);
    const res = await post('prudent-analyst', `/v1/transactions/${ALPHA()}/recommendations`, body);
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const r = RecommendationSchema.parse(res.body);
    expect(r).toMatchObject({
      status: 'open',
      overdue: false,
      alertId,
      investeeResponse: null,
      closed: null,
    });
    id = r.id;
  });

  it('are visible to the investor and the investee, and to nobody else', async () => {
    for (const key of ['investor-a', 'alpha-user'] as const) {
      const res = await call(key, `/v1/transactions/${ALPHA()}/recommendations`);
      expect(res.items.map((i) => i.id)).toEqual([id]);
    }
    expect((await call('investor-b', `/v1/transactions/${ALPHA()}/recommendations`)).status).toBe(404);
  });

  it('take the investee response once; only the investee responds', async () => {
    expect((await post('investor-a', `/v1/recommendations/${id}/response`, { response: 'x' })).status).toBe(
      403,
    );
    expect((await post('horizon-user', `/v1/recommendations/${id}/response`, { response: 'x' })).status).toBe(
      404,
    );
    const res = await post('alpha-user', `/v1/recommendations/${id}/response`, {
      response: 'Agreed. 25 t contracted for delivery by 10 January.',
    });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(RecommendationSchema.parse(res.body).investeeResponse?.text).toBe(
      'Agreed. 25 t contracted for delivery by 10 January.',
    );
    const again = await post('alpha-user', `/v1/recommendations/${id}/response`, { response: 'again' });
    expect([again.status, again.body.code]).toEqual([409, 'recommendation_already_answered']);
    // The investor reads the investee's response.
    const seen = await call('investor-a', `/v1/transactions/${ALPHA()}/recommendations`);
    expect(RecommendationSchema.parse(seen.items[0]).investeeResponse?.by.name).toBe(
      'Alpha Commodities User',
    );
  });

  it('are closed by Prudent only, with a note, once', async () => {
    expect((await post('alpha-user', `/v1/recommendations/${id}/complete`, { note: 'done' })).status).toBe(
      403,
    );
    const res = await post('prudent-admin', `/v1/recommendations/${id}/complete`, {
      note: 'Receipts for 25 t seen at the 14 January visit.',
    });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(RecommendationSchema.parse(res.body)).toMatchObject({ status: 'done', overdue: false });
    const again = await post('prudent-admin', `/v1/recommendations/${id}/withdraw`, { reason: 'x' });
    expect([again.status, again.body.code]).toEqual([409, 'recommendation_not_open']);
    expect(await auditCount('recommendation.closed')).toBe(1);
  });

  it('report overdue when open past the due date', async () => {
    const res = await post('prudent-analyst', `/v1/transactions/${ALPHA()}/recommendations`, {
      title: 'Insure the warehouse stock',
      action: 'Send the insurance certificate.',
      priority: 'medium',
      responsibleParty: 'investee',
      dueDate: '2026-01-01',
    });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(RecommendationSchema.parse(res.body).overdue).toBe(true);
  });
});
