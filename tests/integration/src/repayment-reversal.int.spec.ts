import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  naira,
  organizationScope,
  sampleOrgId,
  sampleTransactionId,
  sampleUserId,
  seedSampleData,
  tenantScope,
  withOrganizationTx,
} from '@ark-prudent/database';
import { app, newTenant, owner } from './clients';

/**
 * Repayment reversal (ADR-034), as the runtime role (prudent_app) and as the schema owner: a
 * reversal is a compensating ledger entry for the whole of one repayment of the same transaction,
 * recorded once, by a Prudent administrator, never under a closed transaction, never changed.
 */
const ownerDb = owner();
const appDb = app(4);
const ALPHA = 'TX-ALPHA-SESAME';
const HORIZON = 'TX-HORIZON-SOYBEANS';

afterAll(async () => {
  await Promise.all([ownerDb.$disconnect(), appDb.$disconnect()]);
});

type OrgKey = Parameters<typeof sampleOrgId>[1];
type Tx = Parameters<Parameters<typeof withOrganizationTx>[2]>[0];
const as = <T>(tenant: string, org: OrgKey, fn: (tx: Tx) => Promise<T>) =>
  withOrganizationTx(appDb, organizationScope(tenantScope(tenant), sampleOrgId(tenant, org)), fn);

let tenant: string;
const txId = (ref = ALPHA) => sampleTransactionId(tenant, ref);
const admin = () => sampleUserId(tenant, 'prudent-admin');

/** A repayment on `ref`, returning its id. */
async function repay(amount: bigint, ref = ALPHA, receivedOn = '2026-12-10'): Promise<string> {
  const id = randomUUID();
  await as(
    tenant,
    'prudent',
    (tx) =>
      tx.$executeRaw`INSERT INTO principal_repayments (id, tenant_id, transaction_id, amount_kobo, received_on, reference, recorded_by_user_id)
        VALUES (${id}::uuid, ${tenant}::uuid, ${txId(ref)}::uuid, ${amount}, ${receivedOn}::date, ${`RCPT-${id.slice(0, 8)}`},
                ${admin()}::uuid)`,
  );
  return id;
}

/** A reversal row, with every field overridable so each rule can be broken on its own. */
const reversalSql = (
  over: Partial<{
    target: string;
    amount: bigint;
    ref: string;
    reason: string | null;
    on: string;
    by: string;
    reference: string;
  }> & { target: string; amount: bigint },
) => {
  const r = {
    ref: ALPHA,
    reason: 'Bounced transfer',
    on: '2026-12-24',
    by: admin(),
    reference: `REV-${randomUUID().slice(0, 8)}`,
    ...over,
  };
  return (db: Tx | typeof ownerDb) =>
    db.$executeRaw`INSERT INTO principal_repayments (id, tenant_id, transaction_id, amount_kobo, received_on, reference,
        recorded_by_user_id, reverses_repayment_id, reversal_reason)
      VALUES (gen_random_uuid(), ${tenant}::uuid, ${txId(r.ref)}::uuid, ${r.amount}, ${r.on}::date, ${r.reference},
              ${r.by}::uuid, ${r.target}::uuid, ${r.reason})`;
};
const asPrudent = (write: (db: Tx) => Promise<unknown>) => as(tenant, 'prudent', write);
const repaid = async (ref = ALPHA) =>
  (
    await ownerDb.$queryRaw<
      { n: bigint }[]
    >`SELECT COALESCE(SUM(amount_kobo), 0)::bigint AS n FROM principal_repayments
      WHERE transaction_id = ${txId(ref)}::uuid`
  )[0]!.n;

beforeAll(async () => {
  tenant = await newTenant(ownerDb, 'reversal');
  await seedSampleData(ownerDb, tenant, 'unused');
});

describe('a reversal (any writer)', () => {
  it('undoes the whole of one repayment: the ledger nets the pair to zero', async () => {
    const before = await repaid();
    const id = await repay(naira(1_000_000));
    expect(await repaid()).toBe(before + naira(1_000_000));
    await asPrudent(reversalSql({ target: id, amount: -naira(1_000_000) }));
    expect(await repaid()).toBe(before);
  });

  it('is for the whole amount, never part of it or more', async () => {
    const id = await repay(naira(500_000));
    for (const amount of [-naira(100_000), -naira(600_000)])
      await expect(asPrudent(reversalSql({ target: id, amount }))).rejects.toThrow(
        /a reversal is for the whole repayment/,
      );
  });

  it('reverses a repayment once, whatever its reference, for the runtime role and the owner', async () => {
    const id = await repay(naira(200_000));
    await asPrudent(reversalSql({ target: id, amount: -naira(200_000) }));
    await expect(asPrudent(reversalSql({ target: id, amount: -naira(200_000) }))).rejects.toThrow(
      /principal_repayments_reversed_once/,
    );
    await expect(reversalSql({ target: id, amount: -naira(200_000) })(ownerDb)).rejects.toThrow(
      /principal_repayments_reversed_once/,
    );
  });

  it('never reverses a reversal', async () => {
    const id = await repay(naira(300_000));
    const reference = `REV-${randomUUID().slice(0, 8)}`;
    await asPrudent(reversalSql({ target: id, amount: -naira(300_000), reference }));
    const [rev] = await ownerDb.$queryRaw<{ id: string }[]>`SELECT id::text FROM principal_repayments
      WHERE transaction_id = ${txId()}::uuid AND reference = ${reference}`;
    await expect(asPrudent(reversalSql({ target: rev!.id, amount: naira(300_000) }))).rejects.toThrow(
      /principal_repayments_entry_kind|cannot itself be reversed/,
    );
    await expect(asPrudent(reversalSql({ target: rev!.id, amount: -naira(300_000) }))).rejects.toThrow(
      /cannot itself be reversed/,
    );
  });

  it('names a repayment of its OWN transaction', async () => {
    const elsewhere = await repay(naira(100_000), HORIZON);
    await expect(asPrudent(reversalSql({ target: elsewhere, amount: -naira(100_000) }))).rejects.toThrow(
      /names a repayment of its own transaction|principal_repayments_reverses_fkey/,
    );
  });

  it('carries a reason and a link, or it is not a reversal; a repayment carries neither', async () => {
    const id = await repay(naira(100_000));
    await expect(
      asPrudent(reversalSql({ target: id, amount: -naira(100_000), reason: '   ' })),
    ).rejects.toThrow(/principal_repayments_entry_kind/);
    await expect(
      asPrudent(reversalSql({ target: id, amount: -naira(100_000), reason: null })),
    ).rejects.toThrow(/principal_repayments_entry_kind/);
    // A negative amount with no link: an unexplained debit to the ledger.
    await expect(
      ownerDb.$executeRaw`INSERT INTO principal_repayments (id, tenant_id, transaction_id, amount_kobo, received_on, reference, recorded_by_user_id)
        VALUES (gen_random_uuid(), ${tenant}::uuid, ${txId()}::uuid, ${-naira(1)}, '2026-12-24', 'NEG', ${admin()}::uuid)`,
    ).rejects.toThrow(/principal_repayments_entry_kind/);
  });

  it('is not dated before the repayment, and is recorded by an active Prudent administrator', async () => {
    const id = await repay(naira(100_000), ALPHA, '2026-12-15');
    await expect(
      asPrudent(reversalSql({ target: id, amount: -naira(100_000), on: '2026-12-14' })),
    ).rejects.toThrow(/not dated before/);
    for (const by of [sampleUserId(tenant, 'prudent-analyst'), sampleUserId(tenant, 'investor-a')])
      await expect(asPrudent(reversalSql({ target: id, amount: -naira(100_000), by }))).rejects.toThrow(
        /only an active Prudent administrator/,
      );
  });

  it('is refused to a party by row-level security', async () => {
    const id = await repay(naira(100_000));
    for (const party of ['investor-a', 'alpha'] as const)
      await expect(as(tenant, party, reversalSql({ target: id, amount: -naira(100_000) }))).rejects.toThrow(
        /row-level security/,
      );
  });

  it('never changes and is never deleted, like every ledger entry', async () => {
    const id = await repay(naira(100_000));
    const reference = `REV-${randomUUID().slice(0, 8)}`;
    await asPrudent(reversalSql({ target: id, amount: -naira(100_000), reference }));
    await expect(
      ownerDb.$executeRaw`UPDATE principal_repayments SET reversal_reason = 'Rewritten' WHERE reference = ${reference}`,
    ).rejects.toThrow(/append-only|refused/);
    await expect(
      ownerDb.$executeRaw`DELETE FROM principal_repayments WHERE reference = ${reference}`,
    ).rejects.toThrow(/append-only|refused/);
  });

  it('keeps a transaction from closing while the reversed principal is outstanding again', async () => {
    const t2 = await newTenant(ownerDb, 'reversal-close');
    await seedSampleData(ownerDb, t2, 'unused');
    const horizon = sampleTransactionId(t2, HORIZON);
    const full = randomUUID();
    await withOrganizationTx(
      appDb,
      organizationScope(tenantScope(t2), sampleOrgId(t2, 'prudent')),
      async (tx) => {
        await tx.$executeRaw`INSERT INTO principal_repayments (id, tenant_id, transaction_id, amount_kobo, received_on, reference, recorded_by_user_id)
        VALUES (${full}::uuid, ${t2}::uuid, ${horizon}::uuid, ${naira(50_000_000)}, '2026-12-10', 'RCPT-FULL',
                ${sampleUserId(t2, 'prudent-admin')}::uuid)`;
        await tx.$executeRaw`INSERT INTO principal_repayments (id, tenant_id, transaction_id, amount_kobo, received_on, reference,
          recorded_by_user_id, reverses_repayment_id, reversal_reason)
        VALUES (gen_random_uuid(), ${t2}::uuid, ${horizon}::uuid, ${-naira(50_000_000)}, '2026-12-24', 'REV-FULL',
                ${sampleUserId(t2, 'prudent-admin')}::uuid, ${full}::uuid, 'Bounced transfer')`;
      },
    );
    await expect(
      withOrganizationTx(
        appDb,
        organizationScope(tenantScope(t2), sampleOrgId(t2, 'prudent')),
        async (tx) => {
          await tx.$executeRaw`UPDATE transactions SET status = 'closed', closed_at = now(),
          closed_by_user_id = ${sampleUserId(t2, 'prudent-admin')}::uuid, closure_reason = 'Repaid' WHERE id = ${horizon}::uuid`;
        },
      ),
    ).rejects.toThrow(/principal of 5000000000 kobo is outstanding/);
  });

  it('is refused under a closed transaction: a reversal never reopens one', async () => {
    const t3 = await newTenant(ownerDb, 'reversal-closed');
    await seedSampleData(ownerDb, t3, 'unused');
    const horizon = sampleTransactionId(t3, HORIZON);
    const prudent = organizationScope(tenantScope(t3), sampleOrgId(t3, 'prudent'));
    const full = randomUUID();
    const by = sampleUserId(t3, 'prudent-admin');
    await withOrganizationTx(appDb, prudent, async (tx) => {
      await tx.$executeRaw`INSERT INTO principal_repayments (id, tenant_id, transaction_id, amount_kobo, received_on, reference, recorded_by_user_id)
        VALUES (${full}::uuid, ${t3}::uuid, ${horizon}::uuid, ${naira(50_000_000)}, '2026-12-10', 'RCPT-FULL', ${by}::uuid)`;
      await tx.$executeRaw`UPDATE transactions SET status = 'closed', closed_at = now(), closed_by_user_id = ${by}::uuid,
        closure_reason = 'Repaid' WHERE id = ${horizon}::uuid`;
      await tx.$executeRaw`UPDATE transaction_access_grants SET status = 'ended', end_kind = 'transaction_closed', ended_at = now(),
        ended_by_user_id = ${by}::uuid, end_reason = 'Repaid' WHERE transaction_id = ${horizon}::uuid AND status = 'active'`;
    });
    const attempt = (db: Tx | typeof ownerDb) =>
      db.$executeRaw`INSERT INTO principal_repayments (id, tenant_id, transaction_id, amount_kobo, received_on, reference,
          recorded_by_user_id, reverses_repayment_id, reversal_reason)
        VALUES (gen_random_uuid(), ${t3}::uuid, ${horizon}::uuid, ${-naira(50_000_000)}, '2026-12-24', 'REV-LATE',
                ${by}::uuid, ${full}::uuid, 'Bounced transfer')`;
    await expect(withOrganizationTx(appDb, prudent, attempt)).rejects.toThrow(/the transaction is closed/);
    await expect(attempt(ownerDb)).rejects.toThrow(/the transaction is closed/);
  });
});
