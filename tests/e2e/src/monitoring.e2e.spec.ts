import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  BookExposureSchema,
  MeSchema,
  PortfolioExposureSchema,
  ProblemDetailsSchema,
  RecordRepaymentResponseSchema,
  TransactionSchema,
} from '@ark-prudent/contracts';
import {
  createDatabaseClient,
  naira,
  sampleOrgId,
  sampleTransactionId,
  seedSampleData,
} from '@ark-prudent/database';
import { type Started, httpOk, startProcess, waitFor } from './processes';

/**
 * The first business milestone, end to end: the BUILT API as a process, a freshly seeded sample
 * book per run, and only HTTP. Every assertion is on what a caller can see or what the ledger
 * holds, never on internals.
 */
const PORT = 3194;
const API = `http://127.0.0.1:${PORT}`;
const owner = createDatabaseClient({
  connectionString: process.env.MIGRATION_DATABASE_URL!,
  applicationName: 'e2e-owner',
});
const T1 = randomUUID();
const T2 = randomUUID();
let api: Started;

const ROLE_OF: Record<string, string> = {
  'prudent-admin': 'prudent_admin',
  'prudent-analyst': 'prudent_analyst',
  'prudent-verifier': 'prudent_verifier',
  'investor-a': 'investor',
  'investor-b': 'investor',
  'alpha-user': 'investee',
  'horizon-user': 'investee',
  'meridian-user': 'investee',
};
const tokens = new Map<string, string>();
async function token(
  externalId: string,
  tenantId: string = T1,
  roles = [ROLE_OF[externalId] ?? 'investor'],
): Promise<string> {
  const key = `${tenantId}|${externalId}|${roles.join(',')}`;
  if (!tokens.has(key)) {
    const res = await fetch(`${API}/dev/auth/token`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ externalId, tenantId, roles }),
    });
    tokens.set(key, ((await res.json()) as { accessToken: string }).accessToken);
  }
  return tokens.get(key)!;
}
async function call(
  externalId: string,
  path: string,
  init: RequestInit & { tenantId?: string; roles?: string[] } = {},
) {
  const res = await fetch(`${API}${path}`, {
    ...init,
    headers: {
      authorization: `Bearer ${await token(externalId, init.tenantId, init.roles)}`,
      'content-type': 'application/json',
      ...(init.headers ?? {}),
    },
  });
  return { status: res.status, body: await res.json() };
}
const refs = (body: unknown) =>
  TransactionSchema.array()
    .parse(body)
    .map((t) => t.reference);
const code = (body: unknown) => ProblemDetailsSchema.parse(body).code;
const txId = (ref: string, tenant = T1) => sampleTransactionId(tenant, ref);
const kobo = (n: number) => naira(n).toString();

beforeAll(async () => {
  await seedSampleData(owner, T1, `e2e-book-${T1.slice(0, 8)}`);
  await seedSampleData(owner, T2, `e2e-book-${T2.slice(0, 8)}`);
  api = startProcess('apps/prudent-platform/dist/main.js', {
    APP_ENV: 'test',
    LOG_LEVEL: 'warn',
    PORT: String(PORT),
    DATABASE_URL: process.env.DATABASE_URL,
    DEV_AUTH_ENABLED: 'true',
  });
  await waitFor(httpOk(`${API}/health/live`), 'API');
});
afterAll(async () => {
  expect(await api.stop()).toBe(0);
  await owner.$disconnect();
});

describe('who sees which transactions', () => {
  it('1. Investor A sees exactly the transactions it finances', async () => {
    const { status, body } = await call('investor-a', '/v1/transactions');
    expect(status).toBe(200);
    expect(refs(body)).toEqual(['TX-ALPHA-SESAME', 'TX-HORIZON-SOYBEANS']);
  });

  it('2. Investor B sees exactly the transaction it finances', async () => {
    expect(refs((await call('investor-b', '/v1/transactions')).body)).toEqual(['TX-MERIDIAN-LITHIUM']);
  });

  it('3. Investor B cannot read Alpha by id (404, so existence does not leak)', async () => {
    const { status, body } = await call('investor-b', `/v1/transactions/${txId('TX-ALPHA-SESAME')}`);
    expect(status).toBe(404);
    expect(code(body)).toBe('not_found');
    expect((await call('investor-b', `/v1/transactions/${txId('TX-ALPHA-SESAME')}/repayments`)).status).toBe(
      404,
    );
    expect(
      (await call('investor-b', `/v1/transactions/${txId('TX-ALPHA-SESAME')}/access-grants`)).status,
    ).toBe(404);
  });

  it('4. Investor A cannot read Meridian by id', async () => {
    expect((await call('investor-a', `/v1/transactions/${txId('TX-MERIDIAN-LITHIUM')}`)).status).toBe(404);
  });

  it('5. an investee sees only its own records, and which investors have access to them', async () => {
    expect(refs((await call('alpha-user', '/v1/transactions')).body)).toEqual(['TX-ALPHA-SESAME']);
    expect((await call('alpha-user', `/v1/transactions/${txId('TX-HORIZON-SOYBEANS')}`)).status).toBe(404);
    const grants = await call('alpha-user', `/v1/transactions/${txId('TX-ALPHA-SESAME')}/access-grants`);
    expect(grants.body).toMatchObject([
      { investor: { name: 'Investor A' }, agreementReference: 'IA-ALPHA-2026-001', status: 'active' },
    ]);
  });

  it('returns the transaction that was asked for, by id', async () => {
    const id = txId('TX-HORIZON-SOYBEANS');
    expect(TransactionSchema.parse((await call('investor-a', `/v1/transactions/${id}`)).body).id).toBe(id);
  });

  it('6. Prudent staff (admin, analyst and verifier) see the whole operational book', async () => {
    for (const s of ['prudent-admin', 'prudent-analyst', 'prudent-verifier'])
      expect(refs((await call(s, '/v1/transactions')).body)).toHaveLength(3);
  });

  it('shows each party only the organizations it deals with', async () => {
    const names = async (s: string) =>
      ((await call(s, '/v1/organizations')).body as { name: string }[]).map((o) => o.name).sort();
    expect(await names('investor-a')).toEqual(['Alpha Commodities', 'Horizon Trading', 'Investor A']);
    expect(await names('alpha-user')).toEqual(['Alpha Commodities', 'Investor A']);
    expect(await names('prudent-admin')).toHaveLength(6);
    expect((await call('investor-a', `/v1/organizations/${sampleOrgId(T1, 'investor-b')}`)).status).toBe(404);
  });
});

describe('the caller cannot choose its own organization', () => {
  it('7. a forged organization id in the query, a header or the token roles gains nothing', async () => {
    const forged = sampleOrgId(T1, 'investor-b');
    const viaQuery = await call(
      'investor-a',
      `/v1/transactions?organizationId=${forged}&investorOrganizationId=${forged}`,
    );
    const viaHeader = await call('investor-a', '/v1/transactions', {
      headers: { 'x-organization-id': forged },
    });
    expect(refs(viaQuery.body)).toEqual(['TX-ALPHA-SESAME', 'TX-HORIZON-SOYBEANS']);
    expect(refs(viaHeader.body)).toEqual(['TX-ALPHA-SESAME', 'TX-HORIZON-SOYBEANS']);
    // Claiming a Prudent role in the token does not make an investor's membership Prudent.
    const escalated = await call('investor-a', '/v1/book/exposure', { roles: ['prudent_admin'] });
    expect(escalated.status).toBe(403);
    expect(code(escalated.body)).toBe('role_mismatch');
    // /v1/me reports the organization from the database, and exposes our user id only, never the
    // identity provider's id (externalId).
    const me = (await call('investor-a', '/v1/me')).body as { user: Record<string, unknown> };
    expect(Object.keys(me.user).sort()).toEqual(['displayName', 'id']);
    expect(MeSchema.parse((await call('investor-a', '/v1/me')).body).organization.id).toBe(
      sampleOrgId(T1, 'investor-a'),
    );
  });

  it('8. a user with no membership is denied', async () => {
    const stranger = await call('nobody-at-all', '/v1/transactions', { roles: ['investor'] });
    expect(stranger.status).toBe(403);
    expect(code(stranger.body)).toBe('membership_required');
    await owner.$executeRaw`INSERT INTO users (id, tenant_id, external_id, display_name)
      VALUES (${randomUUID()}::uuid, ${T1}::uuid, 'no-membership', 'No Membership')`;
    const noMembership = await call('no-membership', '/v1/me', { roles: ['investor'] });
    expect(noMembership.status).toBe(403);
    expect(code(noMembership.body)).toBe('membership_required');
  });

  it('9. a suspended membership is denied', async () => {
    const userId = randomUUID();
    await owner.$executeRaw`INSERT INTO users (id, tenant_id, external_id, display_name)
      VALUES (${userId}::uuid, ${T1}::uuid, 'suspended-investor', 'Suspended')`;
    await owner.$executeRaw`INSERT INTO organization_memberships (id, tenant_id, user_id, organization_id, organization_kind, role, status)
      VALUES (${randomUUID()}::uuid, ${T1}::uuid, ${userId}::uuid, ${sampleOrgId(T1, 'investor-a')}::uuid, 'INVESTOR', 'investor', 'suspended')`;
    const res = await call('suspended-investor', '/v1/transactions', { roles: ['investor'] });
    expect(res.status).toBe(403);
    expect(code(res.body)).toBe('membership_inactive');
  });

  it('enforces route roles: an investor cannot create a transaction, an investee cannot read the book', async () => {
    expect((await call('investor-a', '/v1/transactions', { method: 'POST', body: '{}' })).status).toBe(403);
    expect((await call('alpha-user', '/v1/book/exposure')).status).toBe(403);
    expect((await call('prudent-verifier', '/v1/transactions', { method: 'POST', body: '{}' })).status).toBe(
      403,
    );
  });

  it('13. tenants stay apart: the same external id in another tenant sees that tenant only', async () => {
    const other = await call('investor-a', '/v1/transactions', { tenantId: T2 });
    expect(
      TransactionSchema.array()
        .parse(other.body)
        .map((t) => t.id),
    ).toEqual([txId('TX-ALPHA-SESAME', T2), txId('TX-HORIZON-SOYBEANS', T2)]);
    expect(
      (await call('investor-a', `/v1/transactions/${txId('TX-ALPHA-SESAME')}`, { tenantId: T2 })).status,
    ).toBe(404);
  });
});

describe('exposure is calculated, not stored', () => {
  it('10. reproduces the assessment figures from the ledger', async () => {
    const a = PortfolioExposureSchema.parse((await call('investor-a', '/v1/portfolio/exposure')).body);
    const b = PortfolioExposureSchema.parse((await call('investor-b', '/v1/portfolio/exposure')).body);
    const book = BookExposureSchema.parse((await call('prudent-admin', '/v1/book/exposure')).body);
    expect(a.totals.outstandingPrincipalKobo).toBe(kobo(130_000_000));
    expect(b.totals.outstandingPrincipalKobo).toBe(kobo(50_000_000));
    expect(book.totals.outstandingPrincipalKobo).toBe(kobo(180_000_000));
    expect(Object.fromEntries(a.transactions.map((t) => [t.reference, t.outstandingPrincipalKobo]))).toEqual({
      'TX-ALPHA-SESAME': kobo(80_000_000),
      'TX-HORIZON-SOYBEANS': kobo(50_000_000),
    });
    expect(b.transactions).toEqual([
      expect.objectContaining({
        reference: 'TX-MERIDIAN-LITHIUM',
        outstandingPrincipalKobo: kobo(50_000_000),
      }),
    ]);
    expect(book.byInvestor.map((i) => [i.name, i.totals.outstandingPrincipalKobo])).toEqual([
      ['Investor A', kobo(130_000_000)],
      ['Investor B', kobo(50_000_000)],
    ]);
  });
});

describe('recording repayments (workflow step 8)', () => {
  const repay = (body: object, externalId = 'prudent-analyst', tx = txId('TX-ALPHA-SESAME', T2)) =>
    call(externalId, `/v1/transactions/${tx}/repayments`, {
      method: 'POST',
      body: JSON.stringify(body),
      tenantId: T2,
    });
  const exposureA = async () =>
    PortfolioExposureSchema.parse((await call('investor-a', '/v1/portfolio/exposure', { tenantId: T2 })).body)
      .totals.outstandingPrincipalKobo;

  it('updates both the investor dashboard figure and the investee view, and replays a re-sent receipt', async () => {
    const first = await repay({
      amountKobo: kobo(5_000_000),
      receivedOn: '2026-12-20',
      reference: 'RCPT-ALPHA-002',
    });
    expect(first.status).toBe(201);
    expect(RecordRepaymentResponseSchema.parse(first.body)).toMatchObject({
      replayed: false,
      outstandingPrincipalKobo: kobo(75_000_000),
    });
    expect(await exposureA()).toBe(kobo(125_000_000));
    const alpha = TransactionSchema.parse(
      (await call('alpha-user', `/v1/transactions/${txId('TX-ALPHA-SESAME', T2)}`, { tenantId: T2 })).body,
    );
    expect(alpha.outstandingPrincipalKobo).toBe(kobo(75_000_000));

    const again = await repay({
      amountKobo: kobo(5_000_000),
      receivedOn: '2026-12-20',
      reference: 'RCPT-ALPHA-002',
    });
    expect(again.status).toBe(200);
    expect(again.body).toMatchObject({ replayed: true });
    expect(await exposureA()).toBe(kobo(125_000_000)); // counted once
    const reused = await repay({
      amountKobo: kobo(6_000_000),
      receivedOn: '2026-12-20',
      reference: 'RCPT-ALPHA-002',
    });
    expect(reused.status).toBe(409);
    expect(code(reused.body)).toBe('reference_taken');
  });

  it('11. refuses a repayment that would make outstanding principal negative, and changes nothing', async () => {
    const res = await repay({
      amountKobo: kobo(75_000_001),
      receivedOn: '2026-12-21',
      reference: 'RCPT-TOO-MUCH',
    });
    expect(res.status).toBe(422);
    expect(code(res.body)).toBe('repayment_exceeds_outstanding');
    expect(await exposureA()).toBe(kobo(125_000_000));
  });

  it('12. concurrent repayments cannot over-repay: two ₦50m against ₦75m, exactly one is recorded', async () => {
    const results = await Promise.all([
      repay({ amountKobo: kobo(50_000_000), receivedOn: '2026-12-22', reference: 'RCPT-RACE-1' }),
      repay({ amountKobo: kobo(50_000_000), receivedOn: '2026-12-22', reference: 'RCPT-RACE-2' }),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([201, 422]);
    const ledger = await owner.$queryRaw<{ n: bigint; s: string }[]>`
      SELECT count(*) AS n, SUM(amount_kobo)::text AS s FROM principal_repayments WHERE transaction_id = ${txId('TX-ALPHA-SESAME', T2)}::uuid`;
    expect(Number(ledger[0]!.n)).toBe(3); // seeded 20m, 5m, one of the 50m
    expect(ledger[0]!.s).toBe(naira(75_000_000).toString());
    expect(await exposureA()).toBe(kobo(75_000_000));
  });

  it('only Prudent operators record repayments', async () => {
    const res = await repay(
      { amountKobo: '100', receivedOn: '2026-12-22', reference: 'RCPT-X' },
      'investor-a',
    );
    expect(res.status).toBe(403);
  });
});

describe('creating a transaction (workflow step 1)', () => {
  const body = (over: object = {}) =>
    JSON.stringify({
      reference: 'TX-ALPHA-SESAME-2',
      investeeOrganizationId: sampleOrgId(T2, 'alpha'),
      investorOrganizationId: sampleOrgId(T2, 'investor-b'),
      commodity: 'Sesame',
      capitalDeployedKobo: kobo(40_000_000),
      expectedVolume: '40.000',
      procurementPriceKobo: kobo(1_000_000),
      projectedSalePriceKobo: kobo(1_250_000),
      startDate: '2026-12-01',
      maturityDate: '2027-05-31',
      deviationThresholdBps: 1000,
      agreementReference: 'IB-ALPHA-2026-002',
      ...over,
    });

  it("creates it with the investor's access grant and an audit entry, and the investor can see it at once", async () => {
    const created = await call('prudent-analyst', '/v1/transactions', {
      method: 'POST',
      body: body(),
      tenantId: T2,
    });
    expect(created.status).toBe(201);
    const t = TransactionSchema.parse(created.body);
    expect(t).toMatchObject({
      outstandingPrincipalKobo: kobo(40_000_000),
      investor: { name: 'Investor B' },
      investee: { name: 'Alpha Commodities' },
    });
    expect(refs((await call('investor-b', '/v1/transactions', { tenantId: T2 })).body)).toContain(
      'TX-ALPHA-SESAME-2',
    );
    expect(refs((await call('investor-a', '/v1/transactions', { tenantId: T2 })).body)).not.toContain(
      'TX-ALPHA-SESAME-2',
    );
    const audit = await owner.$queryRaw<{ n: bigint }[]>`
      SELECT count(*) AS n FROM audit_events WHERE tenant_id = ${T2}::uuid AND event_type = 'transaction.created' AND payload->>'transactionId' = ${t.id}`;
    expect(Number(audit[0]!.n)).toBe(1);
  });

  it('refuses a duplicate reference, a party of the wrong kind, and unknown fields', async () => {
    const dup = await call('prudent-analyst', '/v1/transactions', {
      method: 'POST',
      body: body(),
      tenantId: T2,
    });
    expect([dup.status, code(dup.body)]).toEqual([409, 'reference_taken']);
    const wrongKind = await call('prudent-analyst', '/v1/transactions', {
      method: 'POST',
      body: body({ reference: 'TX-BAD-1', investorOrganizationId: sampleOrgId(T2, 'horizon') }),
      tenantId: T2,
    });
    expect([wrongKind.status, code(wrongKind.body)]).toEqual([422, 'invalid_party']);
    const extra = await call('prudent-analyst', '/v1/transactions', {
      method: 'POST',
      body: body({ reference: 'TX-BAD-2', organizationId: sampleOrgId(T2, 'prudent') }),
      tenantId: T2,
    });
    expect([extra.status, code(extra.body)]).toEqual([400, 'validation_failed']);
  });
});

describe('review hardening (S1/session-5)', () => {
  const base = {
    investeeOrganizationId: sampleOrgId(T2, 'meridian'),
    investorOrganizationId: sampleOrgId(T2, 'investor-b'),
    commodity: 'Lithium',
    capitalDeployedKobo: kobo(10_000_000),
    expectedVolume: '5.000',
    procurementPriceKobo: kobo(3_000_000),
    projectedSalePriceKobo: kobo(3_600_000),
    startDate: '2027-02-01',
    maturityDate: '2027-08-31',
    deviationThresholdBps: 1000,
    agreementReference: 'IB-MERIDIAN-2027-001',
  };
  const create = (over: object) =>
    call('prudent-admin', '/v1/transactions', {
      method: 'POST',
      body: JSON.stringify({ ...base, ...over }),
      tenantId: T2,
    });

  it('shows a transaction recorded ahead of its start date to its investor at once', async () => {
    const created = await create({ reference: 'TX-FUTURE-1' });
    expect(created.status).toBe(201);
    const id = TransactionSchema.parse(created.body).id;
    expect((await call('investor-b', `/v1/transactions/${id}`, { tenantId: T2 })).status).toBe(200);
  });

  it('answers 400, not 500, for zero or out-of-range money and zero volume', async () => {
    for (const [i, over] of [
      { capitalDeployedKobo: '0' },
      { procurementPriceKobo: '0' },
      { capitalDeployedKobo: '9999999999999999999' },
      { expectedVolume: '0' },
    ].entries()) {
      const res = await create({ reference: `TX-BAD-MONEY-${i}`, ...over });
      expect([res.status, code(res.body)]).toEqual([400, 'validation_failed']);
    }
    const repay = await call(
      'prudent-admin',
      `/v1/transactions/${txId('TX-MERIDIAN-LITHIUM', T2)}/repayments`,
      {
        method: 'POST',
        body: JSON.stringify({
          amountKobo: '9999999999999999999',
          receivedOn: '2026-12-24',
          reference: 'R-HUGE',
        }),
        tenantId: T2,
      },
    );
    expect([repay.status, code(repay.body)]).toEqual([400, 'validation_failed']);
  });

  it('gives one 201 and one 409 for two concurrent creates with the same reference', async () => {
    const results = await Promise.all([create({ reference: 'TX-RACE' }), create({ reference: 'TX-RACE' })]);
    expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
  });

  it("does not present an investor's portfolio as the book, whatever extra roles the token carries", async () => {
    const book = await call('investor-a', '/v1/book/exposure', { roles: ['investor', 'prudent_verifier'] });
    expect([book.status, code(book.body)]).toEqual([403, 'forbidden']);
    const portfolio = await call('prudent-admin', '/v1/portfolio/exposure', {
      roles: ['prudent_admin', 'investor'],
    });
    expect([portfolio.status, code(portfolio.body)]).toEqual([403, 'forbidden']);
  });
});
