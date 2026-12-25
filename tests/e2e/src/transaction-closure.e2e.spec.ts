import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  AccessGrantSchema,
  ActivityEntrySchema,
  AuditVerificationSchema,
  MarketExposureSchema,
  TransactionSchema,
} from '@ark-prudent/contracts';
import {
  type SampleUserKey,
  createDatabaseClient,
  sampleOrgId,
  sampleTransactionId,
  sampleUserId,
  seedSampleData,
} from '@ark-prudent/database';
import { type Started, httpOk, startProcess, waitFor } from './processes';
import { apiClient, runPasswordHash } from './session';

/**
 * Closing a transaction and the history it leaves (ADR-033), end to end through the built API.
 * Asserted on the rows and the audit trail, not on status codes alone: the closure, the end of the
 * investor's access and both audit entries commit together; nothing is recorded under a closed
 * transaction; the investor that financed it still reads it, read-only, and no one else does; and
 * a repayment racing a closure is decided one after the other, never both, never a 500.
 */
const PORT = 3210;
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
const HORIZON = () => sampleTransactionId(T, 'TX-HORIZON-SOYBEANS');
const code = (r: { body: unknown }) => (r.body as { code?: string }).code;

const count = async (sql: string, id: string) =>
  Number((await owner.$queryRawUnsafe<{ n: bigint }[]>(sql.replace('$ID', `'${id}'::uuid`)))[0]!.n);
const repaymentsOf = (id: string) =>
  count('SELECT count(*) AS n FROM principal_repayments WHERE transaction_id = $ID', id);
const auditOf = async (type: string, id: string) =>
  Number(
    (
      await owner.$queryRaw<{ n: bigint }[]>`SELECT count(*) AS n FROM audit_events
        WHERE event_type = ${type} AND payload ->> 'transactionId' = ${id}`
    )[0]!.n,
  );
const row = async (id: string) =>
  (
    await owner.$queryRaw<
      { status: string; repaid: bigint; capital: bigint; grant: string; kind: string | null }[]
    >`
      SELECT t.status, COALESCE((SELECT sum(amount_kobo) FROM principal_repayments r WHERE r.transaction_id = t.id), 0) AS repaid,
             t.capital_deployed_kobo AS capital, g.status AS grant, g.end_kind AS kind
        FROM transactions t JOIN transaction_access_grants g ON g.transaction_id = t.id WHERE t.id = ${id}::uuid`
  )[0]!;

/** Whether Horizon (the only soybean deal at this point) counts in the caller's market exposure. */
const inMarketExposure = async (key: SampleUserKey) => {
  const res = await call(key, '/v1/market/exposure');
  expect(res.status).toBe(200);
  const m = MarketExposureSchema.parse(res.body);
  return (
    m.notValued.some((n) => n.transactionId === HORIZON()) ||
    m.commodities.some((c) => c.commodity.toLowerCase() === 'soybeans')
  );
};

beforeAll(async () => {
  const passwordHash = await runPasswordHash();
  await seedSampleData(owner, T, `e2e-closure-${T.slice(0, 8)}`, { passwordHash });
  api = startProcess('apps/prudent-platform/dist/main.js', {
    APP_ENV: 'test',
    LOG_LEVEL: 'warn',
    PORT: String(PORT),
    DATABASE_URL: process.env.DATABASE_URL,
    AUTH_SECRET: 'e2e-closure-secret-0123456789abcdefghijklmnopq',
    AUTH_RATE_LIMIT_PER_IP: '10000',
    ALERT_SWEEP_INTERVAL_SECONDS: '0',
  });
  await waitFor(httpOk(`${API}/health/live`), 'API');
});
afterAll(async () => {
  expect(await api.stop()).toBe(0);
  await owner.$disconnect();
});

describe('closing a transaction', () => {
  let milestoneId: string;
  let recommendationId: string;

  it('is refused to anyone but an administrator, while principal is outstanding, and with work open', async () => {
    expect(
      (await post('prudent-analyst', `/v1/transactions/${HORIZON()}/close`, { reason: 'x' })).status,
    ).toBe(403);
    expect((await post('investor-a', `/v1/transactions/${HORIZON()}/close`, { reason: 'x' })).status).toBe(
      403,
    );

    const owed = await post('prudent-admin', `/v1/transactions/${HORIZON()}/close`, { reason: 'Done' });
    expect(owed.status).toBe(409);
    expect(owed.body).toMatchObject({
      code: 'transaction_principal_outstanding',
      meta: { outstandingPrincipal: '5000000000' },
    });

    const milestone = await post('prudent-analyst', `/v1/transactions/${HORIZON()}/milestones`, {
      kind: 'activity',
      title: 'Warehouse receipt',
      dueDate: '2027-01-31',
    });
    expect(milestone.status, JSON.stringify(milestone.body)).toBe(201);
    milestoneId = (milestone.body as { id: string }).id;
    const recommendation = await post('prudent-analyst', `/v1/transactions/${HORIZON()}/recommendations`, {
      title: 'Insure the stock',
      action: 'Take out warehouse insurance.',
      priority: 'medium',
      responsibleParty: 'investee',
      dueDate: '2027-01-15',
    });
    expect(recommendation.status, JSON.stringify(recommendation.body)).toBe(201);
    recommendationId = (recommendation.body as { id: string }).id;

    const paid = await post('prudent-admin', `/v1/transactions/${HORIZON()}/repayments`, {
      amount: '5000000000',
      receivedOn: '2026-12-24',
      reference: 'RCPT-HORIZON-FULL',
    });
    expect(paid.status, JSON.stringify(paid.body)).toBe(201);

    const open = await post('prudent-admin', `/v1/transactions/${HORIZON()}/close`, { reason: 'Done' });
    expect(open.status).toBe(409);
    expect(open.body).toMatchObject({
      code: 'transaction_open_work',
      meta: { openMilestones: 1, unfinishedReports: 0, openRecommendations: 1 },
    });
    const blank = await post('prudent-admin', `/v1/transactions/${HORIZON()}/close`, { reason: '   ' });
    expect(blank.status).toBe(400);
    expect(await row(HORIZON())).toMatchObject({ status: 'active', grant: 'active', kind: null });
    expect(await auditOf('transaction.closed', HORIZON())).toBe(0);
  });

  it('closes once nothing is owed or open: the closure, the end of access and both audit entries together', async () => {
    expect(
      (await post('prudent-analyst', `/v1/milestones/${milestoneId}/cancel`, { reason: 'Stock sold' }))
        .status,
    ).toBe(200);
    expect(
      (
        await post('prudent-analyst', `/v1/recommendations/${recommendationId}/withdraw`, {
          reason: 'Stock sold before it was needed',
        })
      ).status,
    ).toBe(200);

    expect(await inMarketExposure('prudent-admin')).toBe(true);
    expect(await inMarketExposure('investor-a')).toBe(true);
    const closed = await post('prudent-admin', `/v1/transactions/${HORIZON()}/close`, {
      reason: '  Repaid in full; stock sold  ',
    });
    expect(closed.status, JSON.stringify(closed.body)).toBe(200);
    expect(TransactionSchema.parse(closed.body)).toMatchObject({
      status: 'closed',
      outstandingPrincipal: '0',
      closed: {
        by: { id: sampleUserId(T, 'prudent-admin') },
        reason: 'Repaid in full; stock sold',
      },
    });
    expect(await row(HORIZON())).toMatchObject({
      status: 'closed',
      grant: 'ended',
      kind: 'transaction_closed',
    });
    expect(await auditOf('transaction.closed', HORIZON())).toBe(1);
    expect(await auditOf('access_grant.ended', HORIZON())).toBe(1);
    // Repaid and sold: it no longer counts toward anyone's market exposure.
    expect(await inMarketExposure('prudent-admin')).toBe(false);
    expect(await inMarketExposure('investor-a')).toBe(false);
    const verified = await call('prudent-admin', '/v1/audit/verify');
    expect(AuditVerificationSchema.parse(verified.body)).toMatchObject({ intact: true });
  });

  it('is final: nothing more is recorded against it, by any route', async () => {
    const before = await repaymentsOf(HORIZON());
    const attempts: [string, () => Promise<{ status: number; body: unknown }>][] = [
      [
        'close again',
        () => post('prudent-admin', `/v1/transactions/${HORIZON()}/close`, { reason: 'Again' }),
      ],
      [
        'repayment',
        () =>
          post('prudent-admin', `/v1/transactions/${HORIZON()}/repayments`, {
            amount: '1',
            receivedOn: '2026-12-24',
            reference: 'RCPT-LATE',
          }),
      ],
      [
        'amendment',
        () =>
          post('prudent-admin', `/v1/transactions/${HORIZON()}/amendments`, {
            kind: 'correction',
            reason: 'Typo',
            changes: { deviationThresholdBps: 500 },
          }),
      ],
      [
        'milestone',
        () =>
          post('prudent-analyst', `/v1/transactions/${HORIZON()}/milestones`, {
            kind: 'activity',
            title: 'Late',
            dueDate: '2027-02-01',
          }),
      ],
      [
        'report',
        () =>
          post('prudent-analyst', `/v1/transactions/${HORIZON()}/reports`, {
            periodStart: '2026-12-01',
            periodEnd: '2026-12-20',
            visitDates: ['2026-12-18'],
            siteLocation: 'Kano',
            summary: 'Late visit.',
            verifiedVolume: '80',
            findings: [],
          }),
      ],
      [
        'recommendation',
        () =>
          post('prudent-analyst', `/v1/transactions/${HORIZON()}/recommendations`, {
            title: 'Late',
            action: 'Nothing.',
            priority: 'low',
            responsibleParty: 'prudent',
          }),
      ],
      [
        'manual alert',
        () =>
          post('prudent-analyst', `/v1/transactions/${HORIZON()}/alerts`, {
            title: 'Late',
            detail: 'Nothing.',
            severity: 'medium',
          }),
      ],
    ];
    for (const [what, attempt] of attempts) {
      const res = await attempt();
      expect(res.status, `${what}: ${JSON.stringify(res.body)}`).toBe(409);
      expect(code(res), what).toBe('transaction_closed');
    }
    expect(await repaymentsOf(HORIZON())).toBe(before);
    expect(await auditOf('transaction.closed', HORIZON())).toBe(1);
  });
});

describe('the history a closure leaves', () => {
  it('stays with the investor that financed it, read-only: details, repayments, access, milestones, recommendations, activity', async () => {
    const list = await call('investor-a', '/v1/transactions');
    const listed = (list.items as { id: string; status: string }[]).find((t) => t.id === HORIZON());
    expect(listed).toMatchObject({ status: 'closed' });
    expect(
      TransactionSchema.parse((await call('investor-a', `/v1/transactions/${HORIZON()}`)).body).closed,
    ).not.toBeNull();

    const repayments = await call('investor-a', `/v1/transactions/${HORIZON()}/repayments`);
    expect(repayments.status).toBe(200);
    expect(repayments.items as unknown[]).toHaveLength(1);

    const grants = await call('investor-a', `/v1/transactions/${HORIZON()}/access-grants`);
    expect(AccessGrantSchema.array().parse(grants.items)).toEqual([
      expect.objectContaining({ status: 'ended', endKind: 'transaction_closed' }) as unknown,
    ]);
    expect((await call('investor-a', `/v1/transactions/${HORIZON()}/milestones`)).status).toBe(200);
    const recs = await call('investor-a', `/v1/transactions/${HORIZON()}/recommendations`);
    expect(recs.items as unknown[]).toHaveLength(1);

    const activity = await call('investor-a', `/v1/transactions/${HORIZON()}/activity`);
    const types = (activity.items as unknown[]).map((e) => ActivityEntrySchema.parse(e).type);
    expect(types).toEqual(
      expect.arrayContaining(['repayment.recorded', 'transaction.closed', 'access_grant.ended']),
    );

    // Read-only: the investor's roles reach no write route at all.
    expect(
      (
        await post('investor-a', `/v1/transactions/${HORIZON()}/repayments`, {
          amount: '1',
          receivedOn: '2026-12-24',
          reference: 'X',
        })
      ).status,
    ).toBe(403);
  });

  it('stays with its investee, and reaches no other investor', async () => {
    expect((await call('horizon-user', `/v1/transactions/${HORIZON()}`)).status).toBe(200);
    const theirs = await call('horizon-user', `/v1/transactions/${HORIZON()}/activity`);
    expect(theirs.items.map((e) => ActivityEntrySchema.parse(e).type)).toContain('transaction.closed');
    for (const path of ['', '/repayments', '/activity', '/access-grants', '/milestones'])
      expect((await call('investor-b', `/v1/transactions/${HORIZON()}${path}`)).status, path).toBe(404);
    const theirList = await call('investor-b', '/v1/transactions');
    expect((theirList.items as { id: string }[]).map((t) => t.id)).not.toContain(HORIZON());
  });
});

describe('closure racing other writes', () => {
  /** A fresh transaction for Horizon Trading, financed by Investor A, with `paid` of 1000 repaid. */
  async function fresh(paid: string): Promise<string> {
    const opened = await post('prudent-admin', '/v1/transactions', {
      reference: `TX-RACE-${randomUUID().slice(0, 8).toUpperCase()}`,
      investeeOrganizationId: sampleOrgId(T, 'horizon'),
      investorOrganizationId: sampleOrgId(T, 'investor-a'),
      commodity: 'Soybeans',
      capitalDeployed: '1000',
      expectedVolume: '10',
      procurementPrice: '100',
      projectedSalePrice: '120',
      startDate: '2026-12-01',
      maturityDate: '2027-06-30',
      deviationThresholdBps: 1000,
      agreementReference: 'IB-RACE',
    });
    expect(opened.status, JSON.stringify(opened.body)).toBe(201);
    const id = (opened.body as { id: string }).id;
    if (paid !== '0')
      expect(
        (
          await post('prudent-admin', `/v1/transactions/${id}/repayments`, {
            amount: paid,
            receivedOn: '2026-12-20',
            reference: 'RCPT-RACE-1',
          })
        ).status,
      ).toBe(201);
    return id;
  }

  it('decides a final repayment and a closure one after the other: the closure sees the repayment or refuses', async () => {
    for (let round = 0; round < 6; round++) {
      const id = await fresh('600');
      const [repay, close] = await Promise.all([
        post('prudent-admin', `/v1/transactions/${id}/repayments`, {
          amount: '400',
          receivedOn: '2026-12-21',
          reference: 'RCPT-RACE-2',
        }),
        post('prudent-admin', `/v1/transactions/${id}/close`, { reason: 'Repaid' }),
      ]);
      // The repayment always lands: a closure cannot win while 400 is still owed.
      expect(repay.status, JSON.stringify(repay.body)).toBe(201);
      const after = await row(id);
      expect(Number(after.repaid)).toBe(1000);
      if (close.status === 200) expect(after).toMatchObject({ status: 'closed', grant: 'ended' });
      else {
        expect(close.status, JSON.stringify(close.body)).toBe(409);
        expect(code(close)).toBe('transaction_principal_outstanding');
        expect(after).toMatchObject({ status: 'active', grant: 'active' });
      }
    }
  });

  it('lets one of two closures win, and refuses a repayment that arrives with them, never a 500', async () => {
    for (let round = 0; round < 6; round++) {
      const id = await fresh('1000');
      const results = await Promise.all([
        post('prudent-admin', `/v1/transactions/${id}/close`, { reason: 'Repaid' }),
        post('prudent-admin', `/v1/transactions/${id}/close`, { reason: 'Repaid too' }),
        post('prudent-admin', `/v1/transactions/${id}/repayments`, {
          amount: '1',
          receivedOn: '2026-12-21',
          reference: 'RCPT-RACE-LATE',
        }),
      ]);
      const [a, b, repay] = results;
      expect(
        results.map((r) => r.status).every((s) => s < 500),
        JSON.stringify(results.map((r) => r.body)),
      ).toBe(true);
      expect([a.status, b.status].sort()).toEqual([200, 409]);
      expect(code([a, b].find((r) => r.status === 409)!)).toBe('transaction_closed');
      // Nothing is owed, so the repayment is refused either way: too much, or the transaction closed.
      expect(['repayment_exceeds_outstanding', 'transaction_closed']).toContain(code(repay));
      const settled = await row(id);
      expect(settled.status).toBe('closed');
      expect(Number(settled.repaid)).toBe(1000);
      expect(await auditOf('transaction.closed', id)).toBe(1);
    }
  });
});
