import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ActivityEntrySchema, AuditEntrySchema, AuditVerificationSchema } from '@ark-prudent/contracts';
import {
  type SampleUserKey,
  createDatabaseClient,
  sampleTransactionId,
  seedSampleData,
} from '@ark-prudent/database';
import { type Started, httpOk, startProcess, waitFor } from './processes';
import { apiClient, runPasswordHash } from './session';

/**
 * A transaction's history and Prudent's audit view (ADR-032), end to end. Prudent drafts, has a
 * report returned, publishes it, records a repayment and a recommendation; the investor and the
 * investee read the same history without the drafting and review, and nobody else reads it at all.
 */
const PORT = 3207;
const API = `http://127.0.0.1:${PORT}`;
const owner = createDatabaseClient({
  connectionString: process.env.MIGRATION_DATABASE_URL!,
  applicationName: 'e2e-owner',
});
const T = randomUUID();
let api: Started;
const client = apiClient(API);
const call = (key: SampleUserKey, path: string, init: RequestInit = {}) => client.as(T, key, path, init);
const post = (key: SampleUserKey, path: string, body?: unknown) =>
  call(key, path, { method: 'POST', ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
const ALPHA = () => sampleTransactionId(T, 'TX-ALPHA-SESAME');
const types = (r: { items: unknown[] }) => r.items.map((e) => ActivityEntrySchema.parse(e).type);

beforeAll(async () => {
  const passwordHash = await runPasswordHash();
  await seedSampleData(owner, T, `e2e-activity-${T.slice(0, 8)}`, { passwordHash });
  api = startProcess('apps/prudent-platform/dist/main.js', {
    APP_ENV: 'test',
    LOG_LEVEL: 'warn',
    PORT: String(PORT),
    DATABASE_URL: process.env.DATABASE_URL,
    AUTH_DATABASE_URL: process.env.AUTH_DATABASE_URL,
    AUTH_SECRET: 'e2e-activity-secret-0123456789abcdefghijklmnop',
    AUTH_RATE_LIMIT_PER_IP: '10000',
  });
  await waitFor(httpOk(`${API}/health/live`), 'API');

  // The history to read back.
  const draft = await post('prudent-analyst', `/v1/transactions/${ALPHA()}/reports`, {
    periodStart: '2026-12-01',
    periodEnd: '2026-12-20',
    visitDates: ['2026-12-18'],
    siteLocation: 'Dawanau grain market warehouse, Kano',
    summary: 'Procurement is behind plan.',
    verifiedVolume: '80',
    findings: [],
  });
  const reportId = (draft.body as { id: string }).id;
  expect((await post('prudent-analyst', `/v1/reports/${reportId}/submit`)).status).toBe(200);
  expect(
    (await post('prudent-verifier', `/v1/reports/${reportId}/return`, { remarks: 'Recount bay 3' })).status,
  ).toBe(200);
  expect((await post('prudent-analyst', `/v1/reports/${reportId}/submit`)).status).toBe(200);
  expect(
    (await post('prudent-verifier', `/v1/reports/${reportId}/publish`, { issuesFound: true })).status,
  ).toBe(200);
  const repaid = await post('prudent-admin', `/v1/transactions/${ALPHA()}/repayments`, {
    amount: '500000000',
    receivedOn: '2026-12-22',
    reference: 'RPY-ACT-1',
  });
  expect(repaid.status, JSON.stringify(repaid.body)).toBe(201);
});
afterAll(async () => {
  expect(await api.stop()).toBe(0);
  await owner.$disconnect();
});

describe("a transaction's activity", () => {
  it('is the whole history for Prudent, oldest first, with who did each thing', async () => {
    const res = await call('prudent-admin', `/v1/transactions/${ALPHA()}/activity`);
    expect(res.status).toBe(200);
    const kinds = types(res);
    for (const k of [
      'monitoring_report.drafted',
      'monitoring_report.submitted',
      'monitoring_report.returned',
      'monitoring_report.published',
      'alert.raised',
      'repayment.recorded',
    ])
      expect(kinds).toContain(k);
    expect(kinds.indexOf('monitoring_report.drafted')).toBeLessThan(
      kinds.indexOf('monitoring_report.published'),
    );
    const published = res.items
      .map((e) => ActivityEntrySchema.parse(e))
      .find((e) => e.type === 'monitoring_report.published')!;
    expect(published.by?.name).toBe('Prudent Verifier');
    expect(published.details).not.toHaveProperty('byUserId');
    expect(published.details).not.toHaveProperty('transactionId');
  });

  it('is the same history without drafting and review for the investor and the investee', async () => {
    for (const party of ['investor-a', 'alpha-user'] as const) {
      const res = await call(party, `/v1/transactions/${ALPHA()}/activity`);
      expect(res.status).toBe(200);
      const kinds = types(res);
      expect(kinds).toContain('monitoring_report.published');
      expect(kinds).toContain('alert.raised');
      expect(kinds).toContain('repayment.recorded');
      for (const hidden of [
        'monitoring_report.drafted',
        'monitoring_report.submitted',
        'monitoring_report.returned',
      ])
        expect(kinds).not.toContain(hidden);
      expect(JSON.stringify(res.items)).not.toContain('Recount bay 3');
    }
  });

  it('is not found for anyone who cannot see the transaction', async () => {
    expect((await call('investor-b', `/v1/transactions/${ALPHA()}/activity`)).status).toBe(404);
    expect((await call('horizon-user', `/v1/transactions/${ALPHA()}/activity`)).status).toBe(404);
  });
});

describe("Prudent's audit view", () => {
  it('pages through the whole trail in order and verifies the chain', async () => {
    const first = await call('prudent-admin', '/v1/audit?perPage=3');
    expect(first.status).toBe(200);
    const page1 = first.items.map((e) => AuditEntrySchema.parse(e));
    expect(page1).toHaveLength(3);
    const next = first.envelope.meta as { nextCursor: string };
    expect(next.nextCursor).toBe(page1[2]!.seq);
    const second = await call('prudent-admin', `/v1/audit?perPage=3&cursor=${next.nextCursor}`);
    const page2 = second.items.map((e) => AuditEntrySchema.parse(e));
    expect(BigInt(page2[0]!.seq)).toBe(BigInt(page1[2]!.seq) + 1n);
    // Each record follows from the one before it.
    expect(page1[1]!.prevHash).toBe(page1[0]!.hash);

    const filtered = await call('prudent-admin', '/v1/audit?type=repayment.recorded');
    expect(filtered.items.map((e) => AuditEntrySchema.parse(e).type)).toEqual(['repayment.recorded']);

    const verified = await call('prudent-admin', '/v1/audit/verify');
    expect(verified.status).toBe(200);
    expect(AuditVerificationSchema.parse(verified.body)).toMatchObject({ intact: true });
  });

  it('is for administrators only', async () => {
    expect((await call('prudent-analyst', '/v1/audit')).status).toBe(403);
    expect((await call('investor-a', '/v1/audit/verify')).status).toBe(403);
    expect((await call('prudent-admin', '/v1/audit?cursor=abc')).status).toBe(400);
  });
});
