import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  type SampleUserKey,
  createDatabaseClient,
  sampleTransactionId,
  seedSampleData,
} from '@ark-prudent/database';
import { type Started, httpOk, startProcess, waitFor } from './processes';
import { type Item, apiClient, runPasswordHash } from './session';

/**
 * Book-wide work queues (ADR-032): what awaits verification, and which actions are late, across
 * every transaction the caller can see. A filter narrows what the caller sees; it never widens it.
 */
const PORT = 3206;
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
const ids = (r: { items: Item[] }) => r.items.map((x) => x.id);
const ALPHA = () => sampleTransactionId(T, 'TX-ALPHA-SESAME');
const MERIDIAN = () => sampleTransactionId(T, 'TX-MERIDIAN-LITHIUM');

async function draft(transactionId: string) {
  const res = await post('prudent-analyst', `/v1/transactions/${transactionId}/reports`, {
    periodStart: '2026-12-01',
    periodEnd: '2026-12-20',
    visitDates: ['2026-12-18'],
    siteLocation: 'Site visit',
    summary: 'Visit.',
    verifiedVolume: '80',
    findings: [],
  });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return (res.body as { id: string }).id;
}
async function recommend(transactionId: string, dueDate: string, responsibleParty = 'investee') {
  const res = await post('prudent-analyst', `/v1/transactions/${transactionId}/recommendations`, {
    title: `Due ${dueDate}`,
    action: 'Provide the warehouse receipts.',
    priority: 'medium',
    responsibleParty,
    dueDate,
  });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return (res.body as { id: string }).id;
}

beforeAll(async () => {
  const passwordHash = await runPasswordHash();
  await seedSampleData(owner, T, `e2e-queues-${T.slice(0, 8)}`, { passwordHash });
  api = startProcess('apps/prudent-platform/dist/main.js', {
    APP_ENV: 'test',
    LOG_LEVEL: 'warn',
    PORT: String(PORT),
    DATABASE_URL: process.env.DATABASE_URL,
    AUTH_DATABASE_URL: process.env.AUTH_DATABASE_URL,
    AUTH_SECRET: 'e2e-queues-secret-0123456789abcdefghijklmnopqr',
    AUTH_RATE_LIMIT_PER_IP: '10000',
  });
  await waitFor(httpOk(`${API}/health/live`), 'API');
});
afterAll(async () => {
  expect(await api.stop()).toBe(0);
  await owner.$disconnect();
});

describe('the verification queue', () => {
  it('lists submitted reports across the book for Prudent, and nothing unpublished for anyone else', async () => {
    const alphaDraft = await draft(ALPHA());
    const alphaSubmitted = await draft(ALPHA());
    const meridianSubmitted = await draft(MERIDIAN());
    for (const id of [alphaSubmitted, meridianSubmitted])
      expect((await post('prudent-analyst', `/v1/reports/${id}/submit`)).status).toBe(200);

    const queue = await call('prudent-verifier', '/v1/reports?status=submitted');
    expect(queue.status).toBe(200);
    expect(ids(queue).sort()).toEqual([alphaSubmitted, meridianSubmitted].sort());
    expect(
      ids(await call('prudent-verifier', `/v1/reports?status=submitted&transactionId=${MERIDIAN()}`)),
    ).toEqual([meridianSubmitted]);
    expect(ids(await call('prudent-analyst', '/v1/reports?status=draft'))).toEqual([alphaDraft]);

    // Asking for drafts does not show an investor any.
    expect(ids(await call('investor-a', '/v1/reports?status=submitted'))).toEqual([]);
    expect(ids(await call('investor-a', '/v1/reports?status=draft'))).toEqual([]);

    // Published, Investor A (who funded Alpha) sees it; Investor B never does.
    expect(
      (await post('prudent-verifier', `/v1/reports/${alphaSubmitted}/publish`, { issuesFound: true })).status,
    ).toBe(200);
    expect(ids(await call('investor-a', '/v1/reports'))).toEqual([alphaSubmitted]);
    expect(ids(await call('investor-b', '/v1/reports?status=published'))).toEqual([]);
    expect((await call('investor-b', '/v1/reports?status=shredded')).status).toBe(400);
  });
});

describe('late actions', () => {
  it('lists overdue recommendations across the book, and each party sees only its own', async () => {
    const lateAlpha = await recommend(ALPHA(), '2026-12-01');
    const futureAlpha = await recommend(ALPHA(), '2099-01-01');
    const lateMeridian = await recommend(MERIDIAN(), '2026-11-15', 'investor');

    const late = await call('prudent-admin', '/v1/recommendations?overdue=true');
    expect(late.status).toBe(200);
    expect(ids(late).sort()).toEqual([lateAlpha, lateMeridian].sort());
    expect(late.items.every((r) => r.overdue === true)).toBe(true);
    expect(ids(await call('prudent-admin', '/v1/recommendations?overdue=false'))).toEqual([futureAlpha]);
    expect(
      ids(await call('prudent-admin', '/v1/recommendations?overdue=true&responsibleParty=investor')),
    ).toEqual([lateMeridian]);

    // Alpha sees what it owes, never Meridian's.
    expect(ids(await call('alpha-user', '/v1/recommendations?overdue=true'))).toEqual([lateAlpha]);

    // Done is not late any more.
    expect(
      (await post('prudent-admin', `/v1/recommendations/${lateAlpha}/complete`, { note: 'Receipts seen.' }))
        .status,
    ).toBe(200);
    expect(ids(await call('prudent-admin', '/v1/recommendations?overdue=true'))).toEqual([lateMeridian]);
    expect(ids(await call('prudent-admin', '/v1/recommendations?status=done'))).toEqual([lateAlpha]);
    expect((await call('prudent-admin', '/v1/recommendations?overdue=yes')).status).toBe(400);
  });
});
