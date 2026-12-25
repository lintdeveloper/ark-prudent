import { describe, expect, it } from 'vitest';
import { ApiException } from '../../../../infrastructure/api-exception';
import { Milestone, type TransactionTerms } from './milestone.aggregate';

const terms: TransactionTerms = {
  startDate: '2026-10-01',
  maturityDate: '2027-03-31',
  capitalDeployed: 100_000_000_00n,
};
const now = new Date('2026-12-25T09:00:00Z');
const base = {
  tenantId: 'tenant-1',
  transactionId: 'tx-1',
  terms,
  title: 'Procure 100 t of sesame',
  dueDate: '2026-12-31',
  byUserId: 'user-analyst',
  now,
};
const failure = (fn: () => unknown) => {
  try {
    fn();
  } catch (e) {
    if (e instanceof ApiException) return { code: e.code, field: e.details.fields?.[0]?.field };
    throw e;
  }
  throw new Error('expected a refusal');
};
const published = { id: 'report-1', transactionId: 'tx-1', status: 'published' };

describe('Milestone.set', () => {
  it('sets a procurement milestone open, with its volume in shortest form and one event', () => {
    const m = Milestone.set({
      ...base,
      kind: 'procurement',
      targetVolume: '100.000',
      description: ' From Kano ',
    });
    expect(m.toSnapshot()).toMatchObject({ status: 'open', targetVolume: '100', targetAmount: null });
    const events = m.pullDomainEvents();
    expect(events.map((e) => e.getEventName())).toEqual(['milestone.set']);
    expect(events[0]!.payload).toMatchObject({
      kind: 'procurement',
      targetVolume: '100',
      dueDate: '2026-12-31',
      description: 'From Kano',
    });
  });

  it('refuses a target that does not fit the kind, or a missing one', () => {
    expect(failure(() => Milestone.set({ ...base, kind: 'activity', targetVolume: '5' })).code).toBe(
      'milestone_target_not_applicable',
    );
    expect(failure(() => Milestone.set({ ...base, kind: 'repayment', targetVolume: '5' })).field).toBe(
      'targetAmount',
    );
    expect(failure(() => Milestone.set({ ...base, kind: 'procurement' })).field).toBe('targetVolume');
  });

  it("refuses a due date outside the transaction's term, and a repayment above the capital", () => {
    expect(failure(() => Milestone.set({ ...base, kind: 'activity', dueDate: '2026-09-30' })).field).toBe(
      'dueDate',
    );
    expect(failure(() => Milestone.set({ ...base, kind: 'activity', dueDate: '2027-04-01' })).field).toBe(
      'dueDate',
    );
    expect(Milestone.set({ ...base, kind: 'activity', dueDate: '2027-03-31' }).toSnapshot().dueDate).toBe(
      '2027-03-31',
    );
    expect(
      failure(() => Milestone.set({ ...base, kind: 'repayment', targetAmount: '10000000001' })).field,
    ).toBe('targetAmount');
  });
});

describe('Milestone.revise', () => {
  it('records each changed field with its old value, and the reason', () => {
    const m = Milestone.set({ ...base, kind: 'procurement', targetVolume: '100' });
    m.pullDomainEvents();
    m.revise(
      { dueDate: '2027-01-31', targetVolume: '100.0', reason: 'Harvest delayed by rain' },
      terms,
      'user-admin',
      now,
    );
    const [event] = m.pullDomainEvents();
    expect(event!.getEventName()).toBe('milestone.revised');
    expect(event!.payload).toMatchObject({
      changes: { dueDate: { from: '2026-12-31', to: '2027-01-31' } },
      reason: 'Harvest delayed by rain',
      byUserId: 'user-admin',
    });
    expect(Object.keys((event!.payload as { changes: object }).changes)).toEqual(['dueDate']);
  });

  it('refuses a change of nothing, a target of the wrong kind, and a date outside the term', () => {
    const m = Milestone.set({ ...base, kind: 'activity' });
    expect(failure(() => m.revise({ title: base.title, reason: 'r' }, terms, 'u', now)).code).toBe(
      'validation_failed',
    );
    expect(failure(() => m.revise({ targetAmount: '5', reason: 'r' }, terms, 'u', now)).code).toBe(
      'milestone_target_not_applicable',
    );
    expect(failure(() => m.revise({ dueDate: '2027-05-01', reason: 'r' }, terms, 'u', now)).field).toBe(
      'dueDate',
    );
  });
});

describe('Milestone.achieve and cancel', () => {
  it('confirms an activity from a published report on the same transaction', () => {
    const m = Milestone.set({ ...base, kind: 'activity' });
    m.achieve(published, '  Offtake contract seen on site ', 'user-analyst', now);
    expect(m.toSnapshot()).toMatchObject({
      status: 'achieved',
      achievedByReportId: 'report-1',
      achievementNote: 'Offtake contract seen on site',
    });
  });

  it('refuses a draft, a report on another transaction, and any volume or repayment milestone', () => {
    const m = Milestone.set({ ...base, kind: 'activity' });
    expect(failure(() => m.achieve({ ...published, status: 'draft' }, undefined, 'u', now)).field).toBe(
      'reportId',
    );
    expect(failure(() => m.achieve({ ...published, transactionId: 'tx-2' }, undefined, 'u', now)).field).toBe(
      'reportId',
    );
    const volume = Milestone.set({ ...base, kind: 'procurement', targetVolume: '100' });
    expect(failure(() => volume.achieve(published, undefined, 'u', now)).code).toBe('milestone_met_by_data');
  });

  it('achieved and cancelled are final', () => {
    const done = Milestone.set({ ...base, kind: 'activity' });
    done.achieve(published, undefined, 'u', now);
    expect(failure(() => done.cancel('no longer needed', 'u', now)).code).toBe('milestone_not_open');
    const gone = Milestone.set({ ...base, kind: 'activity' });
    gone.cancel('Offtaker withdrew', 'u', now);
    expect(failure(() => gone.revise({ title: 'x', reason: 'r' }, terms, 'u', now)).code).toBe(
      'milestone_not_open',
    );
    expect(failure(() => gone.achieve(published, undefined, 'u', now)).code).toBe('milestone_not_open');
  });
});
