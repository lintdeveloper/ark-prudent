import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  ActivityEntrySchema,
  AuditVerificationSchema,
  MilestoneSchema,
  PortfolioExposureSchema,
  RecordedRepaymentSchema,
  RepaymentSchema,
  TransactionSchema,
} from '@ark-prudent/contracts';
import {
  type SampleUserKey,
  createDatabaseClient,
  sampleOrgId,
  sampleTransactionId,
  seedSampleData,
} from '@ark-prudent/database';
import { type Started, httpOk, startProcess, waitFor } from './processes';
import { apiClient, runPasswordHash } from './session';

/**
 * Repayment reversal (ADR-034), end to end through the built API, asserted on the ledger rows, the
 * outstanding principal both parties see, milestone progress and the audit trail. A repayment
 * recorded in error is undone by a compensating entry, never edited; the deal can then be repaid
 * correctly and closed; once closed, nothing reverses into it.
 */
const PORT = 3211;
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
const FULL = '5000000000'; // Horizon's ₦50m

const ledgerRows = async (id: string) =>
  owner.$queryRaw<{ reference: string; amount: bigint; reverses: string | null }[]>`
    SELECT reference, amount_kobo AS amount, reverses_repayment_id::text AS reverses
      FROM principal_repayments WHERE transaction_id = ${id}::uuid ORDER BY recorded_at, id`;
const outstanding = async (key: SampleUserKey, id = HORIZON()) =>
  TransactionSchema.parse((await call(key, `/v1/transactions/${id}`)).body).outstandingPrincipal;
const auditCount = async (type: string, id: string) =>
  Number(
    (
      await owner.$queryRaw<{ n: bigint }[]>`SELECT count(*) AS n FROM audit_events
        WHERE event_type = ${type} AND payload ->> 'transactionId' = ${id}`
    )[0]!.n,
  );
const repay = (id: string, amount: string, reference: string, key: SampleUserKey = 'prudent-analyst') =>
  post(key, `/v1/transactions/${id}/repayments`, { amount, receivedOn: '2026-12-20', reference });
const reverse = (id: string, repaymentId: string, reference: string, key: SampleUserKey = 'prudent-admin') =>
  post(key, `/v1/transactions/${id}/repayments/${repaymentId}/reversal`, {
    reference,
    reason: 'Transfer bounced',
  });

beforeAll(async () => {
  const passwordHash = await runPasswordHash();
  await seedSampleData(owner, T, `e2e-reversal-${T.slice(0, 8)}`, { passwordHash });
  api = startProcess('apps/prudent-platform/dist/main.js', {
    APP_ENV: 'test',
    LOG_LEVEL: 'warn',
    PORT: String(PORT),
    DATABASE_URL: process.env.DATABASE_URL,
    AUTH_DATABASE_URL: process.env.AUTH_DATABASE_URL,
    AUTH_SECRET: 'e2e-reversal-secret-0123456789abcdefghijklmnopq',
    AUTH_RATE_LIMIT_PER_IP: '10000',
    ALERT_SWEEP_INTERVAL_SECONDS: '0',
  });
  await waitFor(httpOk(`${API}/health/live`), 'API');
});
afterAll(async () => {
  expect(await api.stop()).toBe(0);
  await owner.$disconnect();
});

describe('reversing a repayment recorded in error', () => {
  let milestoneId: string;
  let wrongId: string;
  let reversalId: string;
  let exposureBefore: string;

  it('starts from a repayment that cleared the whole principal and met the repayment milestone', async () => {
    const m = await post('prudent-analyst', `/v1/transactions/${HORIZON()}/milestones`, {
      kind: 'repayment',
      title: 'Principal repaid',
      dueDate: '2027-03-31',
      targetAmount: FULL,
    });
    expect(m.status, JSON.stringify(m.body)).toBe(201);
    milestoneId = (m.body as { id: string }).id;
    exposureBefore = PortfolioExposureSchema.parse((await call('investor-a', '/v1/portfolio/exposure')).body)
      .totals.outstandingPrincipal;

    const paid = await repay(HORIZON(), FULL, 'RCPT-WRONG');
    expect(paid.status, JSON.stringify(paid.body)).toBe(201);
    wrongId = RecordedRepaymentSchema.parse(paid.body).id;
    expect(await outstanding('investor-a')).toBe('0');
    const progress = MilestoneSchema.parse(
      (await call('investor-a', `/v1/milestones/${milestoneId}`)).body,
    ).progress;
    expect(progress.achievedOn).toBe('2026-12-20');
  });

  it('is refused to anyone but an administrator', async () => {
    for (const key of ['prudent-analyst', 'prudent-verifier', 'investor-a', 'horizon-user'] as const)
      expect((await reverse(HORIZON(), wrongId, 'REV-X', key)).status, key).toBe(403);
    expect(await ledgerRows(HORIZON())).toHaveLength(1);
  });

  it('adds a compensating entry: the outstanding principal, exposure and milestone all go back', async () => {
    const res = await reverse(HORIZON(), wrongId, 'REV-1');
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const reversal = RecordedRepaymentSchema.parse(res.body);
    reversalId = reversal.id;
    expect(reversal).toMatchObject({
      kind: 'reversal',
      amount: FULL,
      reference: 'REV-1',
      reverses: { repaymentId: wrongId, reason: 'Transfer bounced' },
      transaction: { outstandingPrincipal: FULL },
    });
    // The original is untouched; the ledger holds both and nets to zero.
    expect(await ledgerRows(HORIZON())).toEqual([
      { reference: 'RCPT-WRONG', amount: 5_000_000_000n, reverses: null },
      { reference: 'REV-1', amount: -5_000_000_000n, reverses: wrongId },
    ]);
    expect(await outstanding('investor-a')).toBe(FULL);
    expect(await outstanding('horizon-user')).toBe(FULL);
    expect(
      PortfolioExposureSchema.parse((await call('investor-a', '/v1/portfolio/exposure')).body).totals
        .outstandingPrincipal,
    ).toBe(exposureBefore);
    const progress = MilestoneSchema.parse(
      (await call('investor-a', `/v1/milestones/${milestoneId}`)).body,
    ).progress;
    expect(progress).toMatchObject({ achievedOn: null, actual: '0' });
    expect(await auditCount('repayment.reversed', HORIZON())).toBe(1);
  });

  it('replays the same reference, and refuses a second reversal, a reversal of a reversal, and the unknown', async () => {
    const again = await reverse(HORIZON(), wrongId, 'REV-1');
    expect(again.status).toBe(200);
    expect(again.headers.get('idempotent-replayed')).toBe('true');
    expect(RecordedRepaymentSchema.parse(again.body).id).toBe(reversalId);

    const twice = await reverse(HORIZON(), wrongId, 'REV-2');
    expect(twice.status).toBe(409);
    expect(twice.body).toMatchObject({ code: 'repayment_already_reversed', meta: { reference: 'REV-1' } });
    const ofReversal = await reverse(HORIZON(), reversalId, 'REV-3');
    expect([ofReversal.status, code(ofReversal)]).toEqual([409, 'repayment_not_reversible']);
    expect((await reverse(HORIZON(), randomUUID(), 'REV-4')).status).toBe(404);
    const blank = await post(
      'prudent-admin',
      `/v1/transactions/${HORIZON()}/repayments/${wrongId}/reversal`,
      {
        reference: 'REV-5',
        reason: '  ',
      },
    );
    expect(blank.status).toBe(400);
    expect(await ledgerRows(HORIZON())).toHaveLength(2);
    expect(await auditCount('repayment.reversed', HORIZON())).toBe(1);
  });

  it('keeps the transaction from closing until it is repaid correctly', async () => {
    const early = await post('prudent-admin', `/v1/transactions/${HORIZON()}/close`, { reason: 'Repaid' });
    expect(early.body).toMatchObject({
      code: 'transaction_principal_outstanding',
      meta: { outstandingPrincipal: FULL },
    });
    // A reference already used, by the repayment or by the reversal, is not reused.
    expect(code(await repay(HORIZON(), FULL, 'REV-1'))).toBe('reference_taken');
    const right = await repay(HORIZON(), FULL, 'RCPT-RIGHT');
    expect(right.status, JSON.stringify(right.body)).toBe(201);
    expect(await outstanding('investor-a')).toBe('0');
    expect(
      MilestoneSchema.parse((await call('investor-a', `/v1/milestones/${milestoneId}`)).body).progress
        .achievedOn,
    ).toBe('2026-12-20');
    const closed = await post('prudent-admin', `/v1/transactions/${HORIZON()}/close`, {
      reason: 'Repaid in full',
    });
    expect(closed.status, JSON.stringify(closed.body)).toBe(200);
  });

  it('never reverses into a closed transaction', async () => {
    const rightId = (await call('prudent-admin', `/v1/transactions/${HORIZON()}/repayments`)).items
      .map((r) => RepaymentSchema.parse(r))
      .find((r) => r.reference === 'RCPT-RIGHT')!.id;
    const late = await reverse(HORIZON(), rightId, 'REV-LATE');
    expect([late.status, code(late)]).toEqual([409, 'transaction_closed']);
    expect(await ledgerRows(HORIZON())).toHaveLength(3);
    expect(
      TransactionSchema.parse((await call('prudent-admin', `/v1/transactions/${HORIZON()}`)).body).status,
    ).toBe('closed');
  });

  it('shows both parties the whole ledger and the reversal in the history; nobody else', async () => {
    const ledger = (await call('investor-a', `/v1/transactions/${HORIZON()}/repayments`)).items.map((r) =>
      RepaymentSchema.parse(r),
    );
    expect(ledger.map((r) => [r.reference, r.kind, r.reversedBy?.reference ?? null])).toEqual([
      ['RCPT-WRONG', 'repayment', 'REV-1'],
      ['REV-1', 'reversal', null],
      ['RCPT-RIGHT', 'repayment', null],
    ]);
    for (const key of ['investor-a', 'horizon-user'] as const) {
      const types = (await call(key, `/v1/transactions/${HORIZON()}/activity`)).items.map(
        (e) => ActivityEntrySchema.parse(e).type,
      );
      expect(types, key).toContain('repayment.reversed');
    }
    expect((await call('investor-b', `/v1/transactions/${HORIZON()}/repayments`)).status).toBe(404);
    expect(
      AuditVerificationSchema.parse((await call('prudent-admin', '/v1/audit/verify')).body),
    ).toMatchObject({
      intact: true,
    });
  });
});

describe('reversal racing other writes', () => {
  async function fresh(paid: string): Promise<{ id: string; repaymentId: string }> {
    const opened = await post('prudent-admin', '/v1/transactions', {
      reference: `TX-REV-${randomUUID().slice(0, 8).toUpperCase()}`,
      investeeOrganizationId: sampleOrgId(T, 'horizon'),
      investorOrganizationId: sampleOrgId(T, 'investor-a'),
      commodity: 'Sorghum',
      capitalDeployed: '1000',
      expectedVolume: '10',
      procurementPrice: '100',
      projectedSalePrice: '120',
      startDate: '2026-12-01',
      maturityDate: '2027-06-30',
      deviationThresholdBps: 1000,
      agreementReference: 'IB-REV',
    });
    expect(opened.status, JSON.stringify(opened.body)).toBe(201);
    const id = (opened.body as { id: string }).id;
    const paidRes = await repay(id, paid, 'RCPT-1', 'prudent-admin');
    expect(paidRes.status).toBe(201);
    return { id, repaymentId: RecordedRepaymentSchema.parse(paidRes.body).id };
  }

  it('lets one of two reversals of the same repayment win, never a 500', async () => {
    for (let round = 0; round < 5; round++) {
      const { id, repaymentId } = await fresh('600');
      const results = await Promise.all([
        reverse(id, repaymentId, 'REV-A'),
        reverse(id, repaymentId, 'REV-B'),
      ]);
      expect(results.map((r) => r.status).sort(), JSON.stringify(results.map((r) => r.body))).toEqual([
        201, 409,
      ]);
      expect(code(results.find((r) => r.status === 409)!)).toBe('repayment_already_reversed');
      expect((await ledgerRows(id)).filter((r) => r.reverses !== null)).toHaveLength(1);
      expect(await outstanding('prudent-admin', id)).toBe('1000');
    }
  });

  it('decides a reversal and a closure one after the other: never closed with principal outstanding', async () => {
    const outcomes = new Set<string>();
    for (let round = 0; round < 6; round++) {
      const { id, repaymentId } = await fresh('1000');
      const [rev, close] = await Promise.all([
        reverse(id, repaymentId, 'REV-RACE'),
        post('prudent-admin', `/v1/transactions/${id}/close`, { reason: 'Repaid' }),
      ]);
      expect([rev.status, close.status].every((s) => s < 500)).toBe(true);
      const t = TransactionSchema.parse((await call('prudent-admin', `/v1/transactions/${id}`)).body);
      if (close.status === 200) {
        expect([rev.status, code(rev)]).toEqual([409, 'transaction_closed']);
        expect(t).toMatchObject({ status: 'closed', outstandingPrincipal: '0' });
      } else {
        expect(rev.status).toBe(201);
        expect(code(close)).toBe('transaction_principal_outstanding');
        expect(t).toMatchObject({ status: 'active', outstandingPrincipal: '1000' });
      }
      outcomes.add(close.status === 200 ? 'closed-first' : 'reversed-first');
    }
    expect(outcomes.size).toBeGreaterThan(0);
  });
});
