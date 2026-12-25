import { describe, expect, it } from 'vitest';
import { type MilestoneFacts, type VerifiedFacts, milestoneProgress } from './progress';

const none: VerifiedFacts = { report: null, repayments: [] };
const report = (volume: string, periodEnd = '2026-11-30') => ({
  id: '018f4be0-0000-7000-8000-0000000000r1',
  reference: 'MR-2026-0001',
  revision: 1,
  volume,
  periodEnd,
  publishedAt: '2026-12-05T10:00:00.000Z',
});
const procurement = (target: string, dueDate = '2026-12-31'): MilestoneFacts => ({
  kind: 'procurement',
  status: 'open',
  dueDate,
  targetVolume: target,
  targetAmount: null,
  confirmedBy: null,
});
const repayment = (target: bigint, dueDate = '2026-12-31'): MilestoneFacts => ({
  kind: 'repayment',
  status: 'open',
  dueDate,
  targetVolume: null,
  targetAmount: target,
  confirmedBy: null,
});

describe('milestoneProgress: procurement', () => {
  it('with no published report: no actual, 0%, upcoming until the due date, overdue after', () => {
    expect(milestoneProgress(procurement('100'), none, '2026-12-25')).toMatchObject({
      status: 'upcoming',
      actual: null,
      progressBps: 0,
      daysToDue: 6,
    });
    expect(milestoneProgress(procurement('100'), none, '2027-01-02')).toMatchObject({
      status: 'overdue',
      daysToDue: -2,
    });
  });

  it('the sample deal: 80 t verified against 100 t is 80%, not met, and names the report', () => {
    const p = milestoneProgress(procurement('100'), { ...none, report: report('80') }, '2026-12-25');
    expect(p).toMatchObject({
      status: 'upcoming',
      actual: '80',
      progressBps: 8000,
      achievedOn: null,
      late: null,
    });
    expect(p.basis).toMatchObject({
      kind: 'report',
      report: { reference: 'MR-2026-0001' },
      periodEnd: '2026-11-30',
    });
  });

  it('met exactly at the target, dated by the report period, on time or late', () => {
    expect(
      milestoneProgress(procurement('100'), { ...none, report: report('100.000') }, '2027-02-01'),
    ).toMatchObject({ status: 'achieved', progressBps: 10000, achievedOn: '2026-11-30', late: false });
    expect(
      milestoneProgress(procurement('100', '2026-11-15'), { ...none, report: report('100') }, '2027-02-01'),
    ).toMatchObject({ status: 'achieved', late: true });
  });

  it('compares decimals exactly: 99.999 is not 100, and progress caps at 100%', () => {
    expect(
      milestoneProgress(procurement('100'), { ...none, report: report('99.999') }, '2026-12-25'),
    ).toMatchObject({ status: 'upcoming', progressBps: 9999 });
    expect(
      milestoneProgress(procurement('50'), { ...none, report: report('120') }, '2026-12-25'),
    ).toMatchObject({
      status: 'achieved',
      progressBps: 10000,
    });
  });
});

describe('milestoneProgress: repayment', () => {
  const ledger = [
    { id: '018f4be0-0000-7000-8000-0000000000p1', amount: 10_000_000_00n, receivedOn: '2026-11-10' },
    { id: '018f4be0-0000-7000-8000-0000000000p2', amount: 10_000_000_00n, receivedOn: '2026-12-20' },
  ];

  it('is met on the date the cumulative total first reaches the target, naming that repayment', () => {
    const p = milestoneProgress(repayment(15_000_000_00n), { ...none, repayments: ledger }, '2026-12-25');
    expect(p).toMatchObject({
      status: 'achieved',
      actual: '2000000000',
      progressBps: 10000,
      achievedOn: '2026-12-20',
      late: false,
      basis: { kind: 'repayment', repaymentId: ledger[1]!.id, receivedOn: '2026-12-20' },
    });
  });

  it('short of the target: the total repaid so far and its share, overdue once the date passes', () => {
    expect(
      milestoneProgress(
        repayment(50_000_000_00n, '2026-12-01'),
        { ...none, repayments: ledger },
        '2026-12-25',
      ),
    ).toMatchObject({ status: 'overdue', actual: '2000000000', progressBps: 4000, achievedOn: null });
  });
});

describe('milestoneProgress: activity and cancelled', () => {
  const activity: MilestoneFacts = {
    kind: 'activity',
    status: 'open',
    dueDate: '2026-12-31',
    targetVolume: null,
    targetAmount: null,
    confirmedBy: null,
  };

  it('an open activity has no figures', () => {
    expect(milestoneProgress(activity, none, '2026-12-25')).toMatchObject({
      status: 'upcoming',
      actual: null,
      progressBps: null,
      basis: null,
    });
  });

  it('a confirmed activity is met as of the cited report period', () => {
    const c = { ...report('0', '2027-01-15'), volume: undefined };
    expect(
      milestoneProgress({ ...activity, status: 'achieved', confirmedBy: c }, none, '2027-02-01'),
    ).toMatchObject({ status: 'achieved', achievedOn: '2027-01-15', late: true, basis: { kind: 'report' } });
  });

  it('cancelled stays cancelled, even when the figures would meet it', () => {
    expect(
      milestoneProgress(
        { ...procurement('50'), status: 'cancelled' },
        { ...none, report: report('80') },
        '2026-12-25',
      ).status,
    ).toBe('cancelled');
    expect(milestoneProgress({ ...activity, status: 'cancelled' }, none, '2027-02-01').status).toBe(
      'cancelled',
    );
  });
});
