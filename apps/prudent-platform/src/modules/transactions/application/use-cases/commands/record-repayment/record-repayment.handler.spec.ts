import { describe, expect, it, vi } from 'vitest';
import type { ActorContext } from '@ark-prudent/auth';
import type { AuditTrailService } from '../../../../../audit/application/audit-trail.service';
import type { MembershipService } from '../../../../../organizations/application/membership.service';
import { type Party, Transaction } from '../../../../domain/model/transaction.aggregate';
import type { ITransactionRepository } from '../../../../domain/repositories';
import { RecordRepaymentCommand } from './record-repayment.command';
import { RecordRepaymentHandler } from './record-repayment.handler';

const readRepayments = vi.hoisted(() => vi.fn());
vi.mock('../../../../infrastructure/persistence/repayment-read', () => ({ readRepayments }));

const investee: Party = { id: 'org-investee', type: 'investee', status: 'active' };
const investor: Party = { id: 'org-investor', type: 'investor', status: 'active' };
const stored = () =>
  Transaction.fromPersistence(
    Transaction.open({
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
    }).toSnapshot(),
    [],
  );

const row = (id: string, transactionId: string) => ({
  id,
  transactionId,
  amount: '2500',
  currency: 'NGN',
  receivedOn: '2026-12-20',
  reference: 'RCPT-1',
  createdAt: '2026-12-20T00:00:00.000Z',
});

function setUp(transaction: Transaction) {
  const member = { userId: 'user-analyst', role: 'prudent_analyst', organization: { type: 'prudent' } };
  const membership = {
    asMember: (_actor: unknown, fn: (tx: unknown, ctx: unknown) => unknown) =>
      fn({}, { member, scope: { tenantId: 'tenant-1' } }),
  } as unknown as MembershipService;
  const audit = { recordEvents: vi.fn() };
  const repository = { findVisibleForUpdate: vi.fn(async () => transaction), saveInTransaction: vi.fn() };
  const handler = new RecordRepaymentHandler(
    membership,
    audit as unknown as AuditTrailService,
    repository as unknown as ITransactionRepository,
  );
  return { handler, audit, repository };
}

const command = (reference: string, amount: string) =>
  new RecordRepaymentCommand({} as ActorContext, '018f4be0-0000-7000-8000-0000000000bb', {
    reference,
    amount,
    receivedOn: '2026-12-20',
  });

describe('RecordRepaymentHandler', () => {
  it('saves a new repayment and records its event in the audit trail', async () => {
    const t = stored();
    const { handler, audit, repository } = setUp(t);
    // The read model returns whatever the save wrote: here, the repayments the aggregate now holds.
    const written: string[] = [];
    const record = t.recordRepayment.bind(t);
    vi.spyOn(t, 'recordRepayment').mockImplementation((input) => {
      const result = record(input);
      written.push(result.repayment.id.value);
      return result;
    });
    readRepayments.mockImplementation(async () => written.map((id) => row(id, t.id.value)));

    const result = await handler.execute(command('RCPT-1', '2500'));
    expect(result.replayed).toBe(false);
    expect(result.recorded.transaction.outstandingPrincipal).toBe('7500');
    expect(repository.saveInTransaction).toHaveBeenCalledTimes(1);
    expect(audit.recordEvents).toHaveBeenCalledTimes(1);
  });

  it('a replay of the same reference writes nothing and records no audit entry', async () => {
    const t = stored();
    const first = t.recordRepayment({
      reference: 'RCPT-1',
      amount: '2500',
      receivedOn: '2026-12-20',
      byUserId: 'u',
    });
    t.pullDomainEvents(); // the first recording is already saved and audited
    readRepayments.mockImplementation(async () => [row(first.repayment.id.value, t.id.value)]);
    const { handler, audit, repository } = setUp(t);

    const result = await handler.execute(command('RCPT-1', '2500'));
    expect(result.replayed).toBe(true);
    expect(result.recorded.id).toBe(first.repayment.id.value);
    expect(result.recorded.transaction.outstandingPrincipal).toBe('7500');
    expect(repository.saveInTransaction).not.toHaveBeenCalled();
    expect(audit.recordEvents).not.toHaveBeenCalled();
  });
});
