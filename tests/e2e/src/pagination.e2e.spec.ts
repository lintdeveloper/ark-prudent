import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  type SampleUserKey,
  createDatabaseClient,
  organizationScope,
  sampleOrgId,
  tenantScope,
  withOrganizationTx,
  sampleTransactionId,
  sampleUserId,
  seedSampleData,
} from '@ark-prudent/database';
import { type Started, httpOk, startProcess, waitFor } from './processes';
import { apiClient, runPasswordHash } from './session';

/**
 * Keyset paging in SQL (ADR-035), asserted on what a client walking the pages actually receives:
 * every row exactly once, in the list's order, however the rows tie; a forged or foreign cursor is
 * a 400, never a 500; and a row inserted between pages does not shift the walk.
 */
const PORT = 3213;
const API = `http://127.0.0.1:${PORT}`;
const owner = createDatabaseClient({
  connectionString: process.env.MIGRATION_DATABASE_URL!,
  applicationName: 'e2e-owner',
});
const T = randomUUID();
let api: Started;
const client = apiClient(API);
const call = (key: SampleUserKey, path: string) => client.as(T, key, path);
const HORIZON = () => sampleTransactionId(T, 'TX-HORIZON-SOYBEANS');

/** Every id of a list, following nextCursor, with the number of pages it took. */
async function walk(
  key: SampleUserKey,
  path: string,
  perPage: number,
): Promise<{ ids: string[]; pages: number }> {
  const ids: string[] = [];
  let cursor: string | null = null;
  let pages = 0;
  do {
    const sep = path.includes('?') ? '&' : '?';
    const res = await call(key, `${path}${sep}perPage=${perPage}${cursor ? `&cursor=${cursor}` : ''}`);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.items.length).toBeLessThanOrEqual(perPage);
    ids.push(...res.items.map((i) => i.id));
    cursor = (res.envelope.meta as { nextCursor: string | null }).nextCursor;
    pages++;
  } while (cursor && pages < 100);
  return { ids, pages };
}

/** Ten recommendations sharing ONE millisecond, four of them one microsecond. */
const TIMES = [
  '2026-12-24 10:00:00.123456+00',
  '2026-12-24 10:00:00.123456+00',
  '2026-12-24 10:00:00.123456+00',
  '2026-12-24 10:00:00.123456+00',
  '2026-12-24 10:00:00.123001+00',
  '2026-12-24 10:00:00.123999+00',
  '2026-12-24 10:00:00.123500+00',
  '2026-12-24 10:00:00.123500+00',
  '2026-12-24 10:00:00.123000+00',
  '2026-12-24 10:00:00.123998+00',
];

beforeAll(async () => {
  const passwordHash = await runPasswordHash();
  await seedSampleData(owner, T, `e2e-paging-${T.slice(0, 8)}`, { passwordHash });
  // As Prudent, through row-level security and the guards, exactly as the API would write them.
  const app = createDatabaseClient({
    connectionString: process.env.DATABASE_URL!,
    applicationName: 'e2e-app',
  });
  await withOrganizationTx(app, organizationScope(tenantScope(T), sampleOrgId(T, 'prudent')), async (tx) => {
    for (const [i, at] of TIMES.entries())
      await tx.$executeRaw`INSERT INTO recommendations (id, tenant_id, transaction_id, title, action, priority,
          responsible_party, created_by_user_id, created_at, updated_at)
        VALUES (gen_random_uuid(), ${T}::uuid, ${HORIZON()}::uuid, ${`Tie ${i}`}, 'Act.', 'low', 'prudent',
                ${sampleUserId(T, 'prudent-analyst')}::uuid, ${at}::timestamptz, ${at}::timestamptz)`;
  });
  await app.$disconnect();
  api = startProcess('apps/prudent-platform/dist/main.js', {
    APP_ENV: 'test',
    LOG_LEVEL: 'warn',
    PORT: String(PORT),
    DATABASE_URL: process.env.DATABASE_URL,
    AUTH_DATABASE_URL: process.env.AUTH_DATABASE_URL,
    AUTH_SECRET: 'e2e-paging-secret-0123456789abcdefghijklmnopqr',
    AUTH_RATE_LIMIT_PER_IP: '10000',
    ALERT_SWEEP_INTERVAL_SECONDS: '0',
  });
  await waitFor(httpOk(`${API}/health/live`), 'API');
});
afterAll(async () => {
  expect(await api.stop()).toBe(0);
  await owner.$disconnect();
});

describe('keyset paging', () => {
  it('walks rows that tie on the same millisecond, each exactly once, in the database order', async () => {
    const expected = (
      await owner.$queryRaw<{ id: string }[]>`SELECT id::text FROM recommendations
        WHERE tenant_id = ${T}::uuid ORDER BY created_at DESC, id DESC`
    ).map((r) => r.id);
    expect(expected).toHaveLength(10);
    for (const perPage of [1, 2, 3, 4, 10, 11]) {
      const { ids, pages } = await walk('prudent-admin', '/v1/recommendations', perPage);
      expect(ids, `perPage=${perPage}`).toEqual(expected);
      expect(pages).toBe(Math.max(1, Math.ceil(10 / perPage)));
    }
    // The transaction's own list pages the same way, for a party too.
    expect((await walk('horizon-user', `/v1/transactions/${HORIZON()}/recommendations`, 3)).ids).toEqual(
      expected,
    );
  });

  it('pages every SQL-paged list to the same rows as one big page', async () => {
    // Activity, alerts and reports for a fresh history on Horizon.
    for (let i = 0; i < 4; i++) {
      const res = await client.as(T, 'prudent-analyst', `/v1/transactions/${HORIZON()}/alerts`, {
        method: 'POST',
        body: JSON.stringify({ title: `Watch ${i}`, detail: 'Seen on the visit.', severity: 'medium' }),
      });
      expect(res.status).toBe(201);
    }
    for (const day of ['10', '11', '12']) {
      const res = await client.as(T, 'prudent-analyst', `/v1/transactions/${HORIZON()}/reports`, {
        method: 'POST',
        body: JSON.stringify({
          periodStart: '2026-12-01',
          periodEnd: `2026-12-${day}`,
          visitDates: [`2026-12-${day}`],
          siteLocation: 'Ibadan',
          summary: 'Counted.',
          findings: [],
        }),
      });
      expect(res.status, JSON.stringify(res.body)).toBe(201);
    }
    for (const path of [
      '/v1/transactions',
      '/v1/alerts',
      `/v1/transactions/${HORIZON()}/alerts`,
      `/v1/transactions/${HORIZON()}/activity`,
      '/v1/reports',
      '/v1/recommendations?overdue=false',
    ]) {
      const whole = (
        await call('prudent-admin', `${path}${path.includes('?') ? '&' : '?'}perPage=100`)
      ).items.map((i) => i.id);
      expect(whole.length, path).toBeGreaterThan(0);
      expect((await walk('prudent-admin', path, 2)).ids, path).toEqual(whole);
    }
  });

  it('does not shift a walk when a row is added between pages', async () => {
    const first = await call('prudent-admin', '/v1/recommendations?perPage=4');
    const cursor = (first.envelope.meta as { nextCursor: string }).nextCursor;
    // Newer than everything: it sorts first, so an offset-based page 2 would repeat a row.
    await client.as(T, 'prudent-analyst', `/v1/transactions/${HORIZON()}/recommendations`, {
      method: 'POST',
      body: JSON.stringify({ title: 'Late', action: 'Act.', priority: 'low', responsibleParty: 'prudent' }),
    });
    const second = await call('prudent-admin', `/v1/recommendations?perPage=4&cursor=${cursor}`);
    const seen = new Set(first.items.map((i) => i.id));
    expect(second.items.some((i) => seen.has(i.id))).toBe(false);
  });

  it('refuses a forged or foreign cursor with 400 invalid_value, never a 500', async () => {
    const enc = (v: unknown) => Buffer.from(JSON.stringify(v)).toString('base64url');
    const foreign = (await call('prudent-admin', '/v1/transactions?perPage=1')).envelope.meta as {
      nextCursor: string;
    };
    for (const cursor of [
      'not-base64-json',
      enc(['2026-13-45 99:00:00+00', randomUUID()]),
      enc(['2026-12-24 10:00:00+00', 'not-a-uuid']),
      enc(['2026-12-24 10:00:00+00']),
      enc({ a: 1 }),
      foreign.nextCursor, // a transactions cursor (reference, id) on the recommendations list
    ]) {
      const res = await call('prudent-admin', `/v1/recommendations?cursor=${encodeURIComponent(cursor)}`);
      expect(res.status, cursor).toBe(400);
      expect(res.body.fields).toEqual([expect.objectContaining({ field: 'cursor', code: 'invalid_value' })]);
    }
  });
});
