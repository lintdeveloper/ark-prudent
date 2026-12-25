import { describe, expect, it } from 'vitest';
import { Money } from '../../../../domain/value-objects/money.vo';
import { ApiException } from '../../../../infrastructure/api-exception';
import {
  AccessGrantEnded,
  RepaymentRecorded,
  TransactionAmended,
  TransactionClosed,
  TransactionOpened,
} from '../events';
import { Repayment } from './repayment.entity';
import { type AmendmentContext, type ClosureContext, type Party, Transaction } from './transaction.aggregate';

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
      reverses: null,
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

describe('Transaction.reverseRepayment (ADR-034)', () => {
  /** Stored with the given repayments against capital of 10000; the ledger as loaded. */
  const withLedger = (...amounts: string[]) => {
    const t = stored();
    amounts.forEach((a, i) => t.recordRepayment(pay(`R${i + 1}`, a, '2026-12-10')));
    return Transaction.fromPersistence(t.toSnapshot(), [...t.newRepayments()]);
  };
  const idOf = (t: Transaction, reference: string) =>
    (t as unknown as { repayments(): Repayment[] }).repayments().find((r) => r.reference === reference)!.id
      .value;
  const reverse = (t: Transaction, repaymentId: string, reference = 'REV-1', on = '2026-12-24') =>
    t.reverseRepayment({ repaymentId, reference, reason: '  Bounced transfer  ', on, byUserId: 'admin-1' });

  it('adds a compensating entry for the whole amount and raises the outstanding principal by it', () => {
    const t = withLedger('6000', '1000');
    expect(t.outstandingPrincipal.toString()).toBe('3000');
    const { reversal, replayed } = reverse(t, idOf(t, 'R1'));
    expect(replayed).toBe(false);
    expect(reversal.isReversal).toBe(true);
    expect(reversal.amount.toString()).toBe('6000');
    expect(reversal.reverses).toEqual({ repaymentId: idOf(t, 'R1'), reason: 'Bounced transfer' });
    expect(t.principalRepaid.toString()).toBe('1000');
    expect(t.outstandingPrincipal.toString()).toBe('9000');
    const [event] = t.pullDomainEvents();
    expect(event!.getEventName()).toBe('repayment.reversed');
    expect(event!.payload).toMatchObject({
      amount: '6000',
      repaymentReference: 'R1',
      outstandingPrincipal: '9000',
    });
  });

  it('is never dated before the repayment it reverses', () => {
    const t = withLedger('6000');
    expect(reverse(t, idOf(t, 'R1'), 'REV-1', '2026-12-01').reversal.receivedOn).toBe('2026-12-10');
  });

  it('replays the same reference for the same repayment, and refuses it for anything else', () => {
    const t = withLedger('6000', '1000');
    const first = reverse(t, idOf(t, 'R1')).reversal;
    const loaded = Transaction.fromPersistence(t.toSnapshot(), [
      ...(t as unknown as { repayments(): Repayment[] }).repayments(),
    ]);
    const again = reverse(loaded, idOf(loaded, 'R1'));
    expect(again).toMatchObject({ replayed: true });
    expect(again.reversal.id.value).toBe(first.id.value);
    expect(failure(() => reverse(loaded, idOf(loaded, 'R2'))).code).toBe('reference_taken');
    // A repayment reference cannot be reused for a reversal either.
    expect(failure(() => reverse(loaded, idOf(loaded, 'R2'), 'R1')).code).toBe('reference_taken');
  });

  it('reverses a repayment once, and never a reversal', () => {
    const t = withLedger('6000');
    reverse(t, idOf(t, 'R1'));
    expect(failure(() => reverse(t, idOf(t, 'R1'), 'REV-2'))).toMatchObject({
      code: 'repayment_already_reversed',
      meta: { reference: 'REV-1' },
    });
    expect(failure(() => reverse(t, idOf(t, 'REV-1'), 'REV-3')).code).toBe('repayment_not_reversible');
  });

  it('refuses an unknown repayment, a blank reason, and a closed transaction', () => {
    const t = withLedger('6000');
    expect(failure(() => reverse(t, 'not-here')).code).toBe('not_found');
    expect(
      failure(() =>
        t.reverseRepayment({
          repaymentId: idOf(t, 'R1'),
          reference: 'X',
          reason: '  ',
          on: '2026-12-24',
          byUserId: 'a',
        }),
      ).fields,
    ).toEqual([expect.objectContaining({ field: 'reason' })]);
    const full = withLedger('10000');
    full.close(
      { reason: 'Repaid', byUserId: 'admin-1' },
      { openMilestones: 0, unfinishedReports: 0, openRecommendations: 0, activeGrant: null },
    );
    const closed = Transaction.fromPersistence(full.toSnapshot(), [
      ...(full as unknown as { repayments(): Repayment[] }).repayments(),
    ]);
    expect(failure(() => reverse(closed, idOf(closed, 'R1'))).code).toBe('transaction_closed');
  });

  it('lets the corrected repayment be recorded again, up to the restored outstanding principal', () => {
    const t = withLedger('10000');
    reverse(t, idOf(t, 'R1'));
    expect(t.recordRepayment(pay('R1-CORRECT', '9000')).replayed).toBe(false);
    expect(t.outstandingPrincipal.toString()).toBe('1000');
    expect(failure(() => t.recordRepayment(pay('R-OVER', '1001'))).code).toBe(
      'repayment_exceeds_outstanding',
    );
  });
});

describe('Transaction.amend (ADR-031)', () => {
  const none: AmendmentContext = {
    hasReport: false,
    latestReportPeriodEnd: null,
    openMilestones: [],
    investorAccessEnded: false,
    archivedParty: null,
  };
  const correction = (changes: Record<string, unknown>) =>
    ({ kind: 'correction', reason: 'Typo at entry', changes }) as Parameters<Transaction['amend']>[0];
  const amendment = (changes: Record<string, unknown>) =>
    ({ kind: 'amendment', amendmentReference: 'AMD-1', effectiveDate: '2026-12-15', changes }) as Parameters<
      Transaction['amend']
    >[0];
  const withRepayment = () => {
    const t = stored();
    t.recordRepayment(pay('RCPT-1', '2000', '2026-12-01'));
    return Transaction.fromPersistence(t.toSnapshot(), [...t.newRepayments()]);
  };

  it('changes the terms, records only what changed with old and new, and raises one event', () => {
    const t = stored();
    const a = t.amend(
      correction({ procurementPrice: '110', expectedVolume: '100.0', deviationThresholdBps: 1500 }),
      none,
      'user-2',
    );
    expect(a).toMatchObject({
      kind: 'correction',
      reason: 'Typo at entry',
      amendmentReference: null,
      effectiveDate: null,
    });
    expect(a.changes).toEqual({
      procurementPrice: { from: '100', to: '110' },
      deviationThresholdBps: { from: 1000, to: 1500 },
    });
    expect(t.toSnapshot()).toMatchObject({ procurementPrice: '110', deviationThresholdBps: 1500 });
    expect(t.pendingAmendment).toBe(a);
    const [event] = t.pullDomainEvents();
    expect(event).toBeInstanceOf(TransactionAmended);
    expect(event!.getEventName()).toBe('transaction.amended');
    expect(event!.payload).toMatchObject({ amendmentId: a.id.value, kind: 'correction', byUserId: 'user-2' });
  });

  it('records an agreed amendment with its reference and effective date', () => {
    const t = stored();
    const a = t.amend(amendment({ maturityDate: '2027-06-30' }), none, 'user-2');
    expect(a).toMatchObject({
      kind: 'amendment',
      amendmentReference: 'AMD-1',
      effectiveDate: '2026-12-15',
      reason: null,
    });
    expect(a.changes).toEqual({ maturityDate: { from: '2027-03-31', to: '2027-06-30' } });
  });

  it('refuses a change of nothing, and never changes the investor', () => {
    expect(
      failure(() => stored().amend(correction({ expectedVolume: '100', unit: 'tonne' }), none, 'u'))
        .fields?.[0]?.field,
    ).toBe('changes');
    expect(
      failure(() => stored().amend(correction({ investorOrganizationId: 'org-other' }), none, 'u')).code,
    ).toBe('transaction_transfer_not_supported');
  });

  it('fixes commodity, unit and start date once a report or a repayment exists', () => {
    for (const [t, ctx] of [
      [withRepayment(), none],
      [stored(), { ...none, hasReport: true }],
    ] as const) {
      const refused = failure(() =>
        t.amend(correction({ commodity: 'Soybeans', startDate: '2026-10-02' }), ctx, 'u'),
      );
      expect(refused.code).toBe('transaction_term_locked');
      expect(refused.fields?.map((f) => f.field)).toEqual(['changes.commodity', 'changes.startDate']);
    }
    expect(stored().amend(correction({ commodity: 'Soybeans' }), none, 'u').changes).toHaveProperty(
      'commodity',
    );
  });

  it('keeps the term around every repayment, report period and open milestone', () => {
    const field = (fn: () => unknown) => failure(fn).fields?.[0];
    expect(
      field(() => withRepayment().amend(amendment({ maturityDate: '2026-11-30' }), none, 'u'))?.message,
    ).toMatch(/received on 2026-12-01/);
    expect(
      field(() =>
        stored().amend(
          amendment({ maturityDate: '2026-12-01' }),
          { ...none, latestReportPeriodEnd: '2026-12-20' },
          'u',
        ),
      )?.message,
    ).toMatch(/ending 2026-12-20/);
    const milestones = {
      ...none,
      openMilestones: [{ title: 'Harvest', dueDate: '2027-02-01', targetAmount: null }],
    };
    expect(
      field(() => stored().amend(amendment({ maturityDate: '2027-01-31' }), milestones, 'u'))?.message,
    ).toMatch(/"Harvest" is due on 2027-02-01, after/);
    expect(field(() => stored().amend(correction({ startDate: '2027-02-02' }), milestones, 'u'))?.field).toBe(
      'changes.startDate',
    );
    expect(
      field(() => stored().amend(correction({ maturityDate: '2026-09-30' }), none, 'u'))?.message,
    ).toMatch(/before the start date/);
    // Moving maturity LATER is never blocked by evidence.
    expect(
      withRepayment().amend(amendment({ maturityDate: '2027-04-30' }), milestones, 'u').changes,
    ).toHaveProperty('maturityDate');
  });

  it('keeps capital at or above the principal repaid and every open repayment target', () => {
    const field = (fn: () => unknown) => failure(fn).fields?.[0];
    expect(
      field(() => withRepayment().amend(correction({ capitalDeployed: '1999' }), none, 'u'))?.field,
    ).toBe('changes.capitalDeployed');
    expect(withRepayment().amend(correction({ capitalDeployed: '2000' }), none, 'u').changes).toEqual({
      capitalDeployed: { from: '10000', to: '2000' },
    });
    const target = {
      ...none,
      openMilestones: [{ title: 'Half repaid', dueDate: '2027-01-31', targetAmount: 5000n }],
    };
    expect(
      field(() => stored().amend(correction({ capitalDeployed: '4999' }), target, 'u'))?.message,
    ).toMatch(/"Half repaid"/);
    expect(stored().amend(correction({ capitalDeployed: '5000' }), target, 'u').changes).toHaveProperty(
      'capitalDeployed',
    );
    expect(
      field(() =>
        stored().amend(correction({ capitalDeployed: '12000' }), { ...none, investorAccessEnded: true }, 'u'),
      )?.message,
    ).toMatch(/access has ended/);
    const archived = { ...none, archivedParty: 'Kano Grains Ltd' };
    expect(failure(() => stored().amend(correction({ capitalDeployed: '12000' }), archived, 'u')).code).toBe(
      'organization_archived',
    );
    // A change that reopens nothing is still allowed.
    expect(stored().amend(correction({ deviationThresholdBps: 1500 }), archived, 'u').changes).toHaveProperty(
      'deviationThresholdBps',
    );
  });
});

describe('Transaction.close (ADR-033)', () => {
  const nothingOpen: ClosureContext = {
    openMilestones: 0,
    unfinishedReports: 0,
    openRecommendations: 0,
    activeGrant: { id: 'grant-1', investorOrgId: 'org-investor' },
  };
  /** Stored with `paid` repaid against capital of 10000. */
  const withRepaid = (paid: string) => {
    const t = stored();
    if (paid !== '0') t.recordRepayment(pay('R1', paid));
    return Transaction.fromPersistence(t.toSnapshot(), [...t.newRepayments()]);
  };
  const close = (t: Transaction, context: ClosureContext = nothingOpen, reason = 'Repaid in full') =>
    t.close({ reason, byUserId: 'admin-1' }, context);

  it('closes a fully repaid transaction, ends its grant BY the closure, and records both', () => {
    const t = withRepaid('10000');
    const closure = close(t, nothingOpen, '  Repaid in full  ');
    expect(closure).toEqual({ reason: 'Repaid in full', byUserId: 'admin-1', grantId: 'grant-1' });
    expect(t.status).toBe('closed');
    expect(t.toSnapshot().status).toBe('closed');
    const events = t.pullDomainEvents();
    expect(events.map((e) => e.getEventName())).toEqual(['transaction.closed', 'access_grant.ended']);
    expect(events[0]).toBeInstanceOf(TransactionClosed);
    expect(events[0]!.payload).toEqual({
      transactionId: t.id.value,
      reason: 'Repaid in full',
      principalRepaid: '10000',
      byUserId: 'admin-1',
    });
    expect(events[1]).toBeInstanceOf(AccessGrantEnded);
    expect(events[1]!.payload).toMatchObject({
      accessGrantId: 'grant-1',
      investorOrganizationId: 'org-investor',
      endKind: 'transaction_closed',
    });
  });

  it('refuses while any principal is outstanding, however little, computed from the ledger', () => {
    for (const paid of ['0', '9999'])
      expect(failure(() => close(withRepaid(paid)))).toMatchObject({
        code: 'transaction_principal_outstanding',
        meta: { outstandingPrincipal: (10_000 - Number(paid)).toString() },
      });
  });

  it('refuses with work still open, naming what', () => {
    for (const open of [
      { openMilestones: 1 },
      { unfinishedReports: 2 },
      { openRecommendations: 1 },
    ] as Partial<ClosureContext>[]) {
      const refused = failure(() => close(withRepaid('10000'), { ...nothingOpen, ...open }));
      expect(refused.code).toBe('transaction_open_work');
      expect(refused.meta).toMatchObject(open);
    }
  });

  it('refuses a blank reason', () => {
    expect(failure(() => close(withRepaid('10000'), nothingOpen, '   ')).code).toBe('validation_failed');
  });

  it('is final: closing again, a repayment and an amendment are all refused', () => {
    const t = withRepaid('10000');
    close(t);
    const reloaded = Transaction.fromPersistence(t.toSnapshot(), []);
    expect(failure(() => close(reloaded)).code).toBe('transaction_closed');
    expect(failure(() => reloaded.recordRepayment(pay('R2', '1'))).code).toBe('transaction_closed');
    expect(
      failure(() =>
        reloaded.amend(
          { kind: 'correction', reason: 'typo', changes: { commodity: 'Sesame seed' } },
          {
            hasReport: false,
            latestReportPeriodEnd: null,
            openMilestones: [],
            investorAccessEnded: true,
            archivedParty: null,
          },
          'admin-1',
        ),
      ).code,
    ).toBe('transaction_closed');
  });

  it('closes even with no active grant left, ending nothing', () => {
    const t = withRepaid('10000');
    expect(close(t, { ...nothingOpen, activeGrant: null }).grantId).toBeNull();
    expect(t.pullDomainEvents().map((e) => e.getEventName())).toEqual(['transaction.closed']);
  });
});
