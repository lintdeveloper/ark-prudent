import { describe, expect, it } from 'vitest';
import { Money } from '../../../../domain/value-objects/money.vo';
import { ApiException } from '../../../../infrastructure/api-exception';
import { RepaymentRecorded, TransactionOpened } from '../events';
import { Repayment } from './repayment.entity';
import { type Party, Transaction } from './transaction.aggregate';

const investee: Party = { id: 'org-investee', type: 'investee', status: 'active' };
const investor: Party = { id: 'org-investor', type: 'investor', status: 'active' };
type Opening = Parameters<typeof Transaction.open>[0];

const opening = (over: Partial<Opening> = {}): Opening => ({
  tenantId: 'tenant-1',
  reference: 'TX-ALPHA-SESAME',
  investee,
  investor,
  commodity: 'Sesame',
  unit: 'tonne',
  currency: 'NGN',
  capitalDeployed: '10000',
  expectedVolume: '100.000',
  procurementPrice: '100',
  projectedSalePrice: '125',
  startDate: '2026-10-01',
  maturityDate: '2027-03-31',
  deviationThresholdBps: 1000,
  agreementReference: 'IB-1',
  byUserId: 'user-1',
  ...over,
});

/** A stored transaction: opened, then read back, so it carries no events and no pending grant. */
const stored = (ledger: Repayment[] = []) =>
  Transaction.fromPersistence(Transaction.open(opening()).toSnapshot(), ledger);
const pay = (reference: string, amount: string, receivedOn = '2026-12-20') => ({
  reference,
  amount,
  receivedOn,
  byUserId: 'user-1',
});
const failure = (fn: () => unknown) => {
  try {
    fn();
  } catch (e) {
    if (e instanceof ApiException) return { code: e.code, fields: e.details.fields, meta: e.details.meta };
    throw e;
  }
  throw new Error('expected a refusal');
};

describe('Transaction.open', () => {
  it("opens with a new id, the investor's access, nothing repaid, and one TransactionOpened event", () => {
    const t = Transaction.open(opening());
    expect(t.id.value).toMatch(/^[0-9a-f-]{36}$/);
    expect(t.initialAccessGrant).toMatchObject({
      investorOrgId: 'org-investor',
      investeeOrgId: 'org-investee',
      agreementReference: 'IB-1',
    });
    expect(t.outstandingPrincipal.equals(Money.create(10_000n, 'NGN'))).toBe(true);
    const [event, ...rest] = t.pullDomainEvents();
    expect(rest).toEqual([]);
    expect(event).toBeInstanceOf(TransactionOpened);
    expect(event!.getEventName()).toBe('transaction.created');
    expect(event!.payload).toEqual({
      transactionId: t.id.value,
      reference: 'TX-ALPHA-SESAME',
      investeeOrganizationId: 'org-investee',
      investorOrganizationId: 'org-investor',
      capitalDeployed: '10000',
      accessGrantId: t.initialAccessGrant!.id.value,
      agreementReference: 'IB-1',
      byUserId: 'user-1',
    });
  });

  it('refuses a party that is the wrong type, suspended, or missing, naming the field', () => {
    expect(failure(() => Transaction.open(opening({ investee: investor })))).toMatchObject({
      code: 'invalid_party',
      fields: [{ field: 'investeeOrganizationId' }],
    });
    expect(
      failure(() => Transaction.open(opening({ investor: { ...investor, status: 'suspended' } }))),
    ).toMatchObject({
      code: 'invalid_party',
      fields: [{ field: 'investorOrganizationId' }],
    });
    expect(failure(() => Transaction.open(opening({ investee: undefined }))).code).toBe('invalid_party');
  });

  it('refuses a maturity before the start, and zero capital', () => {
    expect(failure(() => Transaction.open(opening({ maturityDate: '2026-09-30' })))).toMatchObject({
      code: 'validation_failed',
      fields: [{ field: 'maturityDate' }],
    });
    expect(failure(() => Transaction.open(opening({ capitalDeployed: '0' })))).toMatchObject({
      fields: [{ field: 'capitalDeployed' }],
    });
  });

  it('round-trips through its snapshot, with no pending grant or events once stored', () => {
    const opened = Transaction.open(opening());
    const back = Transaction.fromPersistence(opened.toSnapshot(), []);
    expect(back.equals(opened)).toBe(true);
    expect(back.toSnapshot()).toEqual(opened.toSnapshot());
    expect(back.initialAccessGrant).toBeNull();
    expect(back.pullDomainEvents()).toEqual([]);
  });
});

describe('Transaction.recordRepayment', () => {
  it('reduces outstanding principal, records exactly the new repayment, and raises RepaymentRecorded', () => {
    const t = stored();
    const { repayment, replayed } = t.recordRepayment(pay('RCPT-1', '2500'));
    expect(replayed).toBe(false);
    expect(t.outstandingPrincipal.toString()).toBe('7500');
    expect(t.principalRepaid.toString()).toBe('2500');
    expect(t.newRepayments().map((r) => r.reference)).toEqual(['RCPT-1']);
    const events = t.pullDomainEvents();
    expect(events).toHaveLength(1);
    expect(events[0]).toBeInstanceOf(RepaymentRecorded);
    expect(events[0]!.payload).toEqual({
      repaymentId: repayment.id.value,
      transactionId: t.id.value,
      amount: '2500',
      receivedOn: '2026-12-20',
      reference: 'RCPT-1',
      outstandingPrincipal: '7500',
      byUserId: 'user-1',
    });
  });

  it('treats the same reference with the same amount and date as the same repayment, raising nothing', () => {
    const t = stored();
    t.recordRepayment(pay('RCPT-1', '2500'));
    t.pullDomainEvents();
    const again = t.recordRepayment(pay('RCPT-1', '2500'));
    expect(again.replayed).toBe(true);
    expect(t.outstandingPrincipal.toString()).toBe('7500'); // not taken twice
    expect(t.newRepayments()).toHaveLength(1);
    expect(t.pullDomainEvents()).toEqual([]);
  });

  it('replays a repayment that was recorded before the aggregate was loaded', () => {
    const old = Repayment.fromPersistence({
      id: 'rp-old',
      reference: 'RCPT-OLD',
      amount: Money.create(4000n, 'NGN'),
      receivedOn: '2026-11-01',
      recordedByUserId: 'u',
      recordedAt: new Date('2026-11-01T10:00:00Z'),
    });
    const t = stored([old]);
    const result = t.recordRepayment(pay('RCPT-OLD', '4000', '2026-11-01'));
    expect(result.replayed).toBe(true);
    expect(result.repayment.id.value).toBe('rp-old');
    expect(t.newRepayments()).toEqual([]);
    expect(t.outstandingPrincipal.toString()).toBe('6000');
  });

  it('refuses the same reference with a different amount or date', () => {
    const t = stored();
    t.recordRepayment(pay('RCPT-1', '2500'));
    expect(failure(() => t.recordRepayment(pay('RCPT-1', '2600'))).code).toBe('reference_taken');
    expect(failure(() => t.recordRepayment(pay('RCPT-1', '2500', '2026-12-21'))).code).toBe(
      'reference_taken',
    );
  });

  it('refuses more than the outstanding principal, saying how much is outstanding', () => {
    const t = stored();
    t.recordRepayment(pay('RCPT-1', '9000'));
    expect(failure(() => t.recordRepayment(pay('RCPT-2', '1001')))).toEqual({
      code: 'repayment_exceeds_outstanding',
      fields: [{ field: 'amount', code: 'too_big', message: 'More than the outstanding principal.' }],
      meta: { outstandingPrincipal: '1000', currency: 'NGN' },
    });
    expect(t.recordRepayment(pay('RCPT-3', '1000')).replayed).toBe(false); // exactly the rest is fine
    expect(t.outstandingPrincipal.isZero()).toBe(true);
  });

  it('records amounts in their canonical form, as they are stored, not as they were typed', () => {
    const opened = Transaction.open(opening({ capitalDeployed: '0010000' }));
    expect(opened.pullDomainEvents()[0]!.payload).toMatchObject({ capitalDeployed: '10000' });
    const t = stored();
    t.recordRepayment(pay('RCPT-1', '0100'));
    expect(t.pullDomainEvents()[0]!.payload).toMatchObject({ amount: '100', outstandingPrincipal: '9900' });
    expect(t.recordRepayment(pay('RCPT-1', '100')).replayed).toBe(true); // same amount, either spelling
  });

  it('refuses a zero repayment', () => {
    expect(failure(() => stored().recordRepayment(pay('RCPT-0', '0'))).fields).toEqual([
      { field: 'amount', code: 'invalid_value', message: 'The amount must be more than zero.' },
    ]);
  });
});
