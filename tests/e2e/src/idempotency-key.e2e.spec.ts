import { randomUUID } from 'node:crypto';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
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
 * `Idempotency-Key` on the five money writes (ADR-009, ARK-36), against the built API and a real
 * database: the claim commits in the same transaction as the effect, so every assertion here is on
 * ROWS, not on response codes. Each write is sent twice with one key, as a client retrying after a
 * timeout would; without the key, the same retry is refused, which is the failure the header exists
 * to remove.
 */
const PORT = 3241;
const API = `http://127.0.0.1:${PORT}`;
const owner = createDatabaseClient({
  connectionString: process.env.MIGRATION_DATABASE_URL!,
  applicationName: 'e2e-owner',
});
const T = randomUUID();
const U = randomUUID();
const client = apiClient(API);
let api: Started;

beforeAll(async () => {
  const passwordHash = await runPasswordHash();
  await seedSampleData(owner, T, `e2e-idem-${T.slice(0, 8)}`, { passwordHash });
  await seedSampleData(owner, U, `e2e-idem-${U.slice(0, 8)}`, { passwordHash });
  api = startProcess('apps/prudent-platform/dist/main.js', {
    APP_ENV: 'test',
    EVIDENCE_DIR: await mkdtemp(join(tmpdir(), 'e2e-idem-evidence-')),
    PORT: String(PORT),
    LOG_LEVEL: 'warn',
    DATABASE_URL: process.env.DATABASE_URL,
    AUTH_DATABASE_URL: process.env.AUTH_DATABASE_URL,
    AUTH_SECRET: 'e2e-idempotency-secret-0123456789abcdefghij',
    AUTH_RATE_LIMIT_PER_IP: '10000',
  });
  await waitFor(httpOk(`${API}/health/live`), 'API');
});
afterAll(async () => {
  expect(await api.stop()).toBe(0);
  await owner.$disconnect();
});

/** POST as a sample person of `tenant`, with an Idempotency-Key when one is given. */
const send = (key: SampleUserKey, path: string, body: unknown, idem?: string, tenant = T) =>
  client.as(tenant, key, path, {
    method: 'POST',
    body: JSON.stringify(body),
    ...(idem === undefined ? {} : { headers: { 'idempotency-key': idem } }),
  });

const count = async (sql: TemplateStringsArray, ...values: unknown[]) =>
  Number((await owner.$queryRaw<{ n: bigint }[]>(sql, ...values))[0]!.n);

const replayed = (r: { headers: Headers }) => r.headers.get('idempotent-replayed');

const terms = (reference: string) => ({
  reference,
  investeeOrganizationId: sampleOrgId(T, 'alpha'),
  investorOrganizationId: sampleOrgId(T, 'investor-a'),
  commodity: 'Maize',
  capitalDeployed: '1000000000',
  expectedVolume: '20',
  procurementPrice: '50000000',
  projectedSalePrice: '60000000',
  startDate: '2026-12-01',
  maturityDate: '2027-05-31',
  deviationThresholdBps: 1000,
  agreementReference: 'IA-ALPHA-2026-IDEM',
});

describe('Idempotency-Key on the money writes', () => {
  it('opens, amends, repays, reverses and closes once each, however often each is retried with its key', async () => {
    // 1. Open: the retry replays the transaction, with the same status and body, and one row exists.
    const ref = `TX-IDEM-${T.slice(0, 6).toUpperCase()}`;
    const open1 = await send('prudent-admin', '/v1/transactions', terms(ref), 'open-1');
    const open2 = await send('prudent-admin', '/v1/transactions', terms(ref), 'open-1');
    expect(open1.status, JSON.stringify(open1.body)).toBe(201);
    expect(open2.status).toBe(201);
    expect(open2.body).toEqual(open1.body);
    expect(replayed(open1)).toBeNull();
    expect(replayed(open2)).toBe('true');
    const id = open1.body.id as string;
    expect(
      await count`SELECT count(*) AS n FROM transactions WHERE tenant_id = ${T}::uuid AND reference = ${ref}`,
    ).toBe(1);
    // Without the key the same retry is refused, and the client cannot tell it had succeeded.
    expect((await send('prudent-admin', '/v1/transactions', terms(ref))).status).toBe(409);

    // 2. Amend: no business reference at all. With the key, the retry is the same success.
    const amend = {
      kind: 'correction',
      reason: 'Maturity mistyped',
      changes: { maturityDate: '2027-06-30' },
    };
    const am1 = await send('prudent-analyst', `/v1/transactions/${id}/amendments`, amend, 'amend-1');
    const am2 = await send('prudent-analyst', `/v1/transactions/${id}/amendments`, amend, 'amend-1');
    expect(am1.status, JSON.stringify(am1.body)).toBe(201);
    expect(am2.status).toBe(201);
    expect(am2.body).toEqual(am1.body);
    expect(replayed(am2)).toBe('true');
    expect(
      await count`SELECT count(*) AS n FROM transaction_amendments WHERE transaction_id = ${id}::uuid`,
    ).toBe(1);
    // Without the key, the retry is refused as a change that changes nothing.
    const bare = await send('prudent-analyst', `/v1/transactions/${id}/amendments`, amend);
    expect(bare.status).toBe(400);

    // 3. Repay the whole principal: retried with its key, one row, one credit to the outstanding.
    const repay = { amount: '1000000000', receivedOn: '2026-12-20', reference: 'RCPT-IDEM-1' };
    const r1 = await send('prudent-analyst', `/v1/transactions/${id}/repayments`, repay, 'repay-1');
    const r2 = await send('prudent-analyst', `/v1/transactions/${id}/repayments`, repay, 'repay-1');
    expect(r1.status, JSON.stringify(r1.body)).toBe(201);
    expect(r2.body).toEqual(r1.body);
    expect(replayed(r2)).toBe('true');
    const repaymentId = r1.body.id as string;

    // 4. Reverse it, retried; then record it again so the transaction can close.
    const rev = { reference: 'REV-IDEM-1', reason: 'Bounced' };
    const path = `/v1/transactions/${id}/repayments/${repaymentId}/reversal`;
    const v1 = await send('prudent-admin', path, rev, 'reverse-1');
    const v2 = await send('prudent-admin', path, rev, 'reverse-1');
    expect(v1.status, JSON.stringify(v1.body)).toBe(201);
    expect(v2.body).toEqual(v1.body);
    expect(replayed(v2)).toBe('true');
    expect(
      await count`SELECT count(*) AS n FROM principal_repayments WHERE transaction_id = ${id}::uuid`,
    ).toBe(2);
    const again = { ...repay, reference: 'RCPT-IDEM-2' };
    expect(
      (await send('prudent-analyst', `/v1/transactions/${id}/repayments`, again, 'repay-2')).status,
    ).toBe(201);
    const [sum] = await owner.$queryRaw<{ total: bigint }[]>`
      SELECT coalesce(sum(amount_kobo), 0)::bigint AS total FROM principal_repayments WHERE transaction_id = ${id}::uuid`;
    expect(sum!.total).toBe(1_000_000_000n);

    // 5. Close, retried: one close, both 200 with the same body. Without the key: transaction_closed.
    const c1 = await send('prudent-admin', `/v1/transactions/${id}/close`, { reason: 'Repaid' }, 'close-1');
    const c2 = await send('prudent-admin', `/v1/transactions/${id}/close`, { reason: 'Repaid' }, 'close-1');
    expect(c1.status, JSON.stringify(c1.body)).toBe(200);
    expect(c2.status).toBe(200);
    expect(c2.body).toEqual(c1.body);
    expect(replayed(c2)).toBe('true');
    const bareClose = await send('prudent-admin', `/v1/transactions/${id}/close`, { reason: 'Repaid' });
    expect(bareClose.body.code).toBe('transaction_closed');
  });

  it('refuses a key reused for a different request, and changes nothing', async () => {
    const alpha = sampleTransactionId(T, 'TX-ALPHA-SESAME');
    const before =
      await count`SELECT count(*) AS n FROM principal_repayments WHERE transaction_id = ${alpha}::uuid`;
    const first = { amount: '100000', receivedOn: '2026-12-21', reference: 'RCPT-REUSE-1' };
    expect(
      (await send('prudent-analyst', `/v1/transactions/${alpha}/repayments`, first, 'reuse-1')).status,
    ).toBe(201);
    // Another amount, another route, another person: each is a different request under the same key.
    const cases: [SampleUserKey, string, unknown][] = [
      ['prudent-analyst', `/v1/transactions/${alpha}/repayments`, { ...first, amount: '200000' }],
      [
        'prudent-analyst',
        `/v1/transactions/${alpha}/amendments`,
        { kind: 'correction', reason: 'x', changes: { unit: 'kg' } },
      ],
      ['prudent-admin', `/v1/transactions/${alpha}/repayments`, first],
    ];
    for (const [who, path, body] of cases) {
      const res = await send(who, path, body, 'reuse-1');
      expect(res.status, `${who} ${path}`).toBe(409);
      expect(res.body.code).toBe('idempotency_key_reused');
    }
    expect(
      await count`SELECT count(*) AS n FROM principal_repayments WHERE transaction_id = ${alpha}::uuid`,
    ).toBe(before + 1);
    expect(
      await count`SELECT count(*) AS n FROM transaction_amendments WHERE transaction_id = ${alpha}::uuid`,
    ).toBe(0);
  });

  it('does not use up the key of a request that failed', async () => {
    const horizon = sampleTransactionId(T, 'TX-HORIZON-SOYBEANS');
    const tooMuch = { amount: '99999999999', receivedOn: '2026-12-21', reference: 'RCPT-FAIL-1' };
    const failed = await send('prudent-analyst', `/v1/transactions/${horizon}/repayments`, tooMuch, 'fail-1');
    expect(failed.body.code).toBe('repayment_exceeds_outstanding');
    expect(
      await count`SELECT count(*) AS n FROM idempotency_records WHERE tenant_id = ${T}::uuid AND key = 'fail-1'`,
    ).toBe(0);
    // The same key with a corrected request is a first attempt, not a conflict.
    const fixed = { ...tooMuch, amount: '100000' };
    const ok = await send('prudent-analyst', `/v1/transactions/${horizon}/repayments`, fixed, 'fail-1');
    expect(ok.status, JSON.stringify(ok.body)).toBe(201);
    expect(replayed(ok)).toBeNull();
  });

  it('applies a key sent five times at once exactly once', async () => {
    const meridian = sampleTransactionId(T, 'TX-MERIDIAN-LITHIUM');
    const amend = { kind: 'correction', reason: 'Threshold', changes: { deviationThresholdBps: 1500 } };
    const all = await Promise.all(
      Array.from({ length: 5 }, () =>
        send('prudent-analyst', `/v1/transactions/${meridian}/amendments`, amend, 'race-1'),
      ),
    );
    // Each waits on the first's claim, then replays what it committed.
    expect(all.map((r) => r.status)).toEqual([201, 201, 201, 201, 201]);
    for (const r of all) expect(r.body).toEqual(all[0]!.body);
    expect(all.filter((r) => replayed(r) === 'true')).toHaveLength(4);
    expect(
      await count`SELECT count(*) AS n FROM transaction_amendments WHERE transaction_id = ${meridian}::uuid`,
    ).toBe(1);
  });

  it('keeps one tenant’s keys apart from another’s', async () => {
    const body = { amount: '100000', receivedOn: '2026-12-22', reference: 'RCPT-TENANT-1' };
    const inT = await send(
      'prudent-analyst',
      `/v1/transactions/${sampleTransactionId(T, 'TX-ALPHA-SESAME')}/repayments`,
      body,
      'shared-key',
    );
    const inU = await send(
      'prudent-analyst',
      `/v1/transactions/${sampleTransactionId(U, 'TX-ALPHA-SESAME')}/repayments`,
      body,
      'shared-key',
      U,
    );
    expect([inT.status, inU.status]).toEqual([201, 201]);
    expect(replayed(inU)).toBeNull();
    expect(inU.body.id).not.toBe(inT.body.id);
  });

  it('refuses a body number JSON cannot carry exactly as a 400, with a key as without one', async () => {
    const alpha = sampleTransactionId(T, 'TX-ALPHA-SESAME');
    const raw = '{"amount":12345678901234567890,"receivedOn":"2026-12-22","reference":"RCPT-BIG-1"}';
    for (const headers of [{}, { 'idempotency-key': 'big-1' }]) {
      const res = await client.as(T, 'prudent-analyst', `/v1/transactions/${alpha}/repayments`, {
        method: 'POST',
        body: raw,
        headers,
      });
      expect(res.status, JSON.stringify(headers)).toBe(400);
      expect(res.body.code).toBe('validation_failed');
    }
  });

  it('refuses a malformed key rather than ignoring it', async () => {
    const alpha = sampleTransactionId(T, 'TX-ALPHA-SESAME');
    const res = await send(
      'prudent-admin',
      `/v1/transactions/${alpha}/close`,
      { reason: 'x' },
      'k'.repeat(129),
    );
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('validation_failed');
    expect(
      await count`SELECT count(*) AS n FROM transactions WHERE id = ${alpha}::uuid AND status = 'active'`,
    ).toBe(1);
  });
});
