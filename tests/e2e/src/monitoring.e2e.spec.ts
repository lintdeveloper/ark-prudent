import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  BookExposureSchema,
  MeSchema,
  PortfolioExposureSchema,
  RecordedRepaymentSchema,
  TransactionSchema,
} from '@ark-prudent/contracts';
import {
  type SampleUserKey,
  createDatabaseClient,
  naira,
  sampleOrgId,
  sampleTransactionId,
  sampleUserId,
  seedSampleData,
} from '@ark-prudent/database';
import { type Started, httpOk, startProcess, waitFor } from './processes';
import { apiClient, createLogin, fieldCodes, runPasswordHash } from './session';

/**
 * The first business milestone, end to end: the BUILT API as a process, a freshly seeded sample
 * book per run, and only HTTP. Every caller signs in with email and password, as a portal does.
 * Every assertion is on what a caller can see or what the ledger holds, never on internals.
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
const client = apiClient(API);

/** Call as a seeded sample user (T1 unless `tenantId` says otherwise). */
function call(key: SampleUserKey, path: string, init: RequestInit & { tenantId?: string } = {}) {
  const { tenantId = T1, ...rest } = init;
  return client.as(tenantId, key, path, rest);
}
const refs = (body: unknown) =>
  TransactionSchema.array()
    .parse(body)
    .map((t) => t.reference);
const code = (body: unknown) => (body as { code: string }).code;
const txId = (ref: string, tenant = T1) => sampleTransactionId(tenant, ref);
const kobo = (n: number) => naira(n).toString();

beforeAll(async () => {
  const passwordHash = await runPasswordHash();
  await seedSampleData(owner, T1, `e2e-book-${T1.slice(0, 8)}`, { passwordHash });
  await seedSampleData(owner, T2, `e2e-book-${T2.slice(0, 8)}`, { passwordHash });
  api = startProcess('apps/prudent-platform/dist/main.js', {
    APP_ENV: 'test',
    LOG_LEVEL: 'warn',
    PORT: String(PORT),
    DATABASE_URL: process.env.DATABASE_URL,
    AUTH_DATABASE_URL: process.env.AUTH_DATABASE_URL,
    AUTH_SECRET: 'e2e-monitoring-secret-0123456789abcdefghijklmnop',
    // Every test signs in from 127.0.0.1; the per-IP limit has its own e2e in auth.e2e.spec.ts.
    AUTH_RATE_LIMIT_PER_IP: '10000',
  });
  await waitFor(httpOk(`${API}/health/live`), 'API');
});
afterAll(async () => {
  expect(await api.stop()).toBe(0);
  await owner.$disconnect();
});

describe('who sees which transactions', () => {
  it('1. Investor A sees exactly the transactions it finances', async () => {
    const { status, items } = await call('investor-a', '/v1/transactions');
    expect(status).toBe(200);
    expect(refs(items)).toEqual(['TX-ALPHA-SESAME', 'TX-HORIZON-SOYBEANS']);
  });

  it('2. Investor B sees exactly the transaction it finances', async () => {
    expect(refs((await call('investor-b', '/v1/transactions')).items)).toEqual(['TX-MERIDIAN-LITHIUM']);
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
    expect(refs((await call('alpha-user', '/v1/transactions')).items)).toEqual(['TX-ALPHA-SESAME']);
    expect((await call('alpha-user', `/v1/transactions/${txId('TX-HORIZON-SOYBEANS')}`)).status).toBe(404);
    const grants = await call('alpha-user', `/v1/transactions/${txId('TX-ALPHA-SESAME')}/access-grants`);
    expect(grants.items).toMatchObject([
      { investor: { name: 'Investor A' }, agreementReference: 'IA-ALPHA-2026-001', status: 'active' },
    ]);
  });

  it('returns the transaction that was asked for, by id', async () => {
    const id = txId('TX-HORIZON-SOYBEANS');
    expect(TransactionSchema.parse((await call('investor-a', `/v1/transactions/${id}`)).body).id).toBe(id);
  });

  it('6. Prudent staff (admin, analyst and verifier) see the whole operational book', async () => {
    for (const s of ['prudent-admin', 'prudent-analyst', 'prudent-verifier'] as const)
      expect(refs((await call(s, '/v1/transactions')).items)).toHaveLength(3);
  });

  it('shows each party only the organizations it deals with', async () => {
    const names = async (s: SampleUserKey) =>
      (await call(s, '/v1/organizations')).items.map((o) => String(o.name)).sort();
    expect(await names('investor-a')).toEqual(['Alpha Commodities', 'Horizon Trading', 'Investor A']);
    expect(await names('alpha-user')).toEqual(['Alpha Commodities', 'Investor A']);
    expect(await names('prudent-admin')).toHaveLength(6);
    expect((await call('investor-a', `/v1/organizations/${sampleOrgId(T1, 'investor-b')}`)).status).toBe(404);
  });
});

describe('the caller cannot choose its own organization', () => {
  it('7. a forged organization id in the query, a header or the sign-in body gains nothing', async () => {
    const forged = sampleOrgId(T1, 'investor-b');
    const viaQuery = await call(
      'investor-a',
      `/v1/transactions?organizationId=${forged}&investorOrganizationId=${forged}`,
    );
    const viaHeader = await call('investor-a', '/v1/transactions', {
      headers: { 'x-organization-id': forged },
    });
    // Unknown query parameters are refused outright, naming each one.
    expect(viaQuery.status).toBe(400);
    expect(fieldCodes(viaQuery)).toEqual([
      ['organizationId', 'not_allowed'],
      ['investorOrganizationId', 'not_allowed'],
    ]);
    expect(refs(viaHeader.items)).toEqual(['TX-ALPHA-SESAME', 'TX-HORIZON-SOYBEANS']);
    // A session carries no organization and no role, and sign-in will not accept one.
    const smuggled = await client.send('/v1/auth/sign-in', {
      method: 'POST',
      body: JSON.stringify({
        email: 'investor.a@x.test',
        password: 'whatever-password',
        tenantId: T2,
        role: 'prudent_admin',
      }),
    });
    expect(smuggled.status).toBe(400);
    expect(fieldCodes(smuggled)).toEqual([
      ['tenantId', 'not_allowed'],
      ['role', 'not_allowed'],
    ]);
    // /v1/me reports the organization from the database, and exposes our user id only, never the
    // login's id (externalId).
    const me = MeSchema.parse((await call('investor-a', '/v1/me')).body);
    expect(Object.keys(me.user).sort()).toEqual(['displayName', 'id']);
    expect(MeSchema.parse((await call('investor-a', '/v1/me')).body).organization.id).toBe(
      sampleOrgId(T1, 'investor-a'),
    );
  });

  it('8. a user with no membership cannot sign in, and is told only that the credentials are wrong', async () => {
    // ADR-036: a session is created only for a person with an active membership in an active
    // organization, so the guard's `membership_required` is now a second line, not the first.
    const stranger = `stranger.${randomUUID().slice(0, 8)}@x.test`;
    await createLogin(owner, T1, stranger);
    await expect(client.asEmail(stranger, '/v1/transactions')).rejects.toThrow(/401 .*invalid_credentials/);
    const noMembership = `no-membership.${randomUUID().slice(0, 8)}@x.test`;
    await createLogin(owner, T1, noMembership, { id: randomUUID(), displayName: 'No Membership' });
    await expect(client.asEmail(noMembership, '/v1/me')).rejects.toThrow(/401 .*invalid_credentials/);
  });

  it("9. a membership suspended behind the API's back is still denied per request, and the session can sign itself out", async () => {
    // The lifecycle routes end sessions when they suspend (ADR-036). This suspends by a direct
    // write, which ends nothing, to prove the guard still reads the membership on every request.
    const userId = randomUUID();
    const membershipId = randomUUID();
    const email = `suspended.${randomUUID().slice(0, 8)}@x.test`;
    await createLogin(owner, T1, email, { id: userId, displayName: 'Suspended' });
    await owner.$executeRaw`INSERT INTO organization_memberships (id, tenant_id, user_id, organization_id, organization_type, role, effective_from)
      VALUES (${membershipId}::uuid, ${T1}::uuid, ${userId}::uuid, ${sampleOrgId(T1, 'investor-a')}::uuid, 'investor', 'investor', now() - interval '1 day')`;
    expect((await client.asEmail(email, '/v1/me')).status).toBe(200);
    await owner.$executeRaw`
      UPDATE organization_memberships
         SET status = 'suspended', status_changed_at = now(), status_reason = 'Direct write in a test',
             status_changed_by_user_id = ${sampleUserId(T1, 'prudent-admin')}::uuid
       WHERE id = ${membershipId}::uuid`;
    const res = await client.asEmail(email, '/v1/transactions');
    expect([res.status, code(res.body)]).toEqual([403, 'membership_inactive']);
    expect((await client.asEmail(email, '/v1/auth/sign-out', { method: 'POST' })).status).toBe(200);
  });

  it('enforces route roles: an investor cannot create a transaction, an investee cannot read the book', async () => {
    expect((await call('investor-a', '/v1/transactions', { method: 'POST', body: '{}' })).status).toBe(403);
    expect((await call('alpha-user', '/v1/book/exposure')).status).toBe(403);
    expect((await call('prudent-verifier', '/v1/transactions', { method: 'POST', body: '{}' })).status).toBe(
      403,
    );
  });

  it('13. tenants stay apart: the same sample role in another tenant sees that tenant only', async () => {
    const other = await call('investor-a', '/v1/transactions', { tenantId: T2 });
    expect(
      TransactionSchema.array()
        .parse(other.items)
        .map((t) => t.id),
    ).toEqual([txId('TX-ALPHA-SESAME', T2), txId('TX-HORIZON-SOYBEANS', T2)]);
    expect(
      (await call('investor-a', `/v1/transactions/${txId('TX-ALPHA-SESAME')}`, { tenantId: T2 })).status,
    ).toBe(404);
    expect((await call('investor-a', `/v1/transactions/${txId('TX-ALPHA-SESAME', T2)}`)).status).toBe(404);
  });
});

describe('exposure is calculated, not stored', () => {
  it('10. reproduces the assessment figures from the ledger', async () => {
    const a = PortfolioExposureSchema.parse((await call('investor-a', '/v1/portfolio/exposure')).body);
    const b = PortfolioExposureSchema.parse((await call('investor-b', '/v1/portfolio/exposure')).body);
    const book = BookExposureSchema.parse((await call('prudent-admin', '/v1/book/exposure')).body);
    expect(a.totals.outstandingPrincipal).toBe(kobo(130_000_000));
    expect(b.totals.outstandingPrincipal).toBe(kobo(50_000_000));
    expect(book.totals.outstandingPrincipal).toBe(kobo(180_000_000));
    expect(Object.fromEntries(a.transactions.map((t) => [t.reference, t.outstandingPrincipal]))).toEqual({
      'TX-ALPHA-SESAME': kobo(80_000_000),
      'TX-HORIZON-SOYBEANS': kobo(50_000_000),
    });
    expect(b.transactions).toEqual([
      expect.objectContaining({
        reference: 'TX-MERIDIAN-LITHIUM',
        outstandingPrincipal: kobo(50_000_000),
      }),
    ]);
    expect(book.byInvestor.map((i) => [i.name, i.totals.outstandingPrincipal])).toEqual([
      ['Investor A', kobo(130_000_000)],
      ['Investor B', kobo(50_000_000)],
    ]);
  });
});

describe('recording repayments (workflow step 8)', () => {
  const repay = (body: object, as: SampleUserKey = 'prudent-analyst', tx = txId('TX-ALPHA-SESAME', T2)) =>
    call(as, `/v1/transactions/${tx}/repayments`, {
      method: 'POST',
      body: JSON.stringify(body),
      tenantId: T2,
    });
  const exposureA = async () =>
    PortfolioExposureSchema.parse((await call('investor-a', '/v1/portfolio/exposure', { tenantId: T2 })).body)
      .totals.outstandingPrincipal;

  it('updates both the investor dashboard figure and the investee view, and replays a re-sent receipt', async () => {
    const first = await repay({
      amount: kobo(5_000_000),
      receivedOn: '2026-12-20',
      reference: 'RCPT-ALPHA-002',
    });
    expect(first.status).toBe(201);
    const recorded = RecordedRepaymentSchema.parse(first.body);
    expect(recorded).toMatchObject({ amount: kobo(5_000_000), currency: 'NGN', reference: 'RCPT-ALPHA-002' });
    expect(recorded.transaction).toMatchObject({
      reference: 'TX-ALPHA-SESAME',
      outstandingPrincipal: kobo(75_000_000),
    });
    expect(first.envelope.message).toBe('Repayment recorded');
    expect(first.headers.get('idempotent-replayed')).toBeNull();
    expect(await exposureA()).toBe(kobo(125_000_000));
    const alpha = TransactionSchema.parse(
      (await call('alpha-user', `/v1/transactions/${txId('TX-ALPHA-SESAME', T2)}`, { tenantId: T2 })).body,
    );
    expect(alpha.outstandingPrincipal).toBe(kobo(75_000_000));

    const again = await repay({
      amount: kobo(5_000_000),
      receivedOn: '2026-12-20',
      reference: 'RCPT-ALPHA-002',
    });
    expect(again.status).toBe(200);
    expect(again.headers.get('idempotent-replayed')).toBe('true');
    expect(RecordedRepaymentSchema.parse(again.body).id).toBe(recorded.id);
    expect(await exposureA()).toBe(kobo(125_000_000)); // counted once
    const reused = await repay({
      amount: kobo(6_000_000),
      receivedOn: '2026-12-20',
      reference: 'RCPT-ALPHA-002',
    });
    expect(reused.status).toBe(409);
    expect(code(reused.body)).toBe('reference_taken');
  });

  it('11. refuses a repayment that would make outstanding principal negative, and changes nothing', async () => {
    const res = await repay({
      amount: kobo(75_000_001),
      receivedOn: '2026-12-21',
      reference: 'RCPT-TOO-MUCH',
    });
    expect(res.status).toBe(422);
    expect(res.body).toMatchObject({
      code: 'repayment_exceeds_outstanding',
      fields: [{ field: 'amount', code: 'too_big' }],
      meta: { outstandingPrincipal: kobo(75_000_000), currency: 'NGN' },
    });
    expect(await exposureA()).toBe(kobo(125_000_000));
  });

  it('12. concurrent repayments cannot over-repay: two ₦50m against ₦75m, exactly one is recorded', async () => {
    const results = await Promise.all([
      repay({ amount: kobo(50_000_000), receivedOn: '2026-12-22', reference: 'RCPT-RACE-1' }),
      repay({ amount: kobo(50_000_000), receivedOn: '2026-12-22', reference: 'RCPT-RACE-2' }),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([201, 422]);
    const ledger = await owner.$queryRaw<{ n: bigint; s: string }[]>`
      SELECT count(*) AS n, SUM(amount_kobo)::text AS s FROM principal_repayments WHERE transaction_id = ${txId('TX-ALPHA-SESAME', T2)}::uuid`;
    expect(Number(ledger[0]!.n)).toBe(3); // seeded 20m, 5m, one of the 50m
    expect(ledger[0]!.s).toBe(naira(75_000_000).toString());
    expect(await exposureA()).toBe(kobo(75_000_000));
  });

  it('only Prudent operators record repayments', async () => {
    const res = await repay({ amount: '100', receivedOn: '2026-12-22', reference: 'RCPT-X' }, 'investor-a');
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
      capitalDeployed: kobo(40_000_000),
      expectedVolume: '40.000',
      procurementPrice: kobo(1_000_000),
      projectedSalePrice: kobo(1_250_000),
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
      outstandingPrincipal: kobo(40_000_000),
      investor: { name: 'Investor B' },
      investee: { name: 'Alpha Commodities' },
    });
    expect(refs((await call('investor-b', '/v1/transactions', { tenantId: T2 })).items)).toContain(
      'TX-ALPHA-SESAME-2',
    );
    expect(refs((await call('investor-a', '/v1/transactions', { tenantId: T2 })).items)).not.toContain(
      'TX-ALPHA-SESAME-2',
    );
    const audit = await owner.$queryRaw<{ n: bigint }[]>`
      SELECT count(*) AS n FROM audit_events WHERE tenant_id = ${T2}::uuid AND event_type = 'transaction.created' AND payload->>'transactionId' = ${t.id}`;
    expect(Number(audit[0]!.n)).toBe(1);
  });

  it('refuses a duplicate reference, a party of the wrong type, and unknown fields', async () => {
    const dup = await call('prudent-analyst', '/v1/transactions', {
      method: 'POST',
      body: body(),
      tenantId: T2,
    });
    expect([dup.status, code(dup.body)]).toEqual([409, 'reference_taken']);
    const wrongType = await call('prudent-analyst', '/v1/transactions', {
      method: 'POST',
      body: body({ reference: 'TX-BAD-1', investorOrganizationId: sampleOrgId(T2, 'horizon') }),
      tenantId: T2,
    });
    expect([wrongType.status, code(wrongType.body)]).toEqual([422, 'invalid_party']);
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
    capitalDeployed: kobo(10_000_000),
    expectedVolume: '5.000',
    procurementPrice: kobo(3_000_000),
    projectedSalePrice: kobo(3_600_000),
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
      { capitalDeployed: '0' },
      { procurementPrice: '0' },
      { capitalDeployed: '9999999999999999999' },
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
          amount: '9999999999999999999',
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

  it("does not present an investor's portfolio as the book, nor Prudent's book as a portfolio", async () => {
    const book = await call('investor-a', '/v1/book/exposure');
    expect([book.status, code(book.body)]).toEqual([403, 'forbidden']);
    const portfolio = await call('prudent-admin', '/v1/portfolio/exposure');
    expect([portfolio.status, code(portfolio.body)]).toEqual([403, 'forbidden']);
  });

  it('refuses money sent as a JSON number, naming the field', async () => {
    const res = await create({ reference: 'TX-NUMBER-MONEY', capitalDeployed: 10_000_000 });
    expect(res.status).toBe(400);
    expect(res.body).toMatchObject({
      code: 'validation_failed',
      fields: [{ field: 'capitalDeployed', code: 'invalid_amount' }],
    });
  });

  it('pages a list with a cursor, and every page is in the envelope', async () => {
    const first = await call('prudent-admin', '/v1/transactions?perPage=2', { tenantId: T2 });
    expect(first.envelope).toMatchObject({
      status: true,
      message: 'Transactions retrieved',
      meta: { perPage: 2 },
    });
    const cursor = (first.envelope.meta as { nextCursor: string }).nextCursor;
    // Cursors are opaque since ADR-035: the last row's sort key, not its id. A raw id, which this
    // list used to accept, is refused rather than silently restarting the walk.
    expect(cursor).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(cursor).not.toBe(first.items[1]!.id);
    const legacy = await call('prudent-admin', `/v1/transactions?perPage=2&cursor=${first.items[1]!.id}`, {
      tenantId: T2,
    });
    expect(legacy.status).toBe(400);
    expect(legacy.body).toMatchObject({
      code: 'validation_failed',
      fields: [{ field: 'cursor', code: 'invalid_value' }],
    });
    const second = await call('prudent-admin', `/v1/transactions?perPage=2&cursor=${cursor}`, {
      tenantId: T2,
    });
    const all = await call('prudent-admin', '/v1/transactions?perPage=100', { tenantId: T2 });
    expect([...first.items, ...second.items].map((t) => t.id)).toEqual(
      all.items.slice(0, first.items.length + second.items.length).map((t) => t.id),
    );
  });
});
