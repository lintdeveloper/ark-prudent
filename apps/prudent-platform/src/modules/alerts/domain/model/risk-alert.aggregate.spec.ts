import { describe, expect, it } from 'vitest';
import { ApiException } from '../../../../infrastructure/api-exception';
import { RiskAlert, type Reading } from './risk-alert.aggregate';
import { evaluateShortfall } from './shortfall';

const T0 = new Date('2026-12-27T09:00:00Z');
const at = (m: number) => new Date(T0.getTime() + m * 60_000);
let n = 0;
const reading = (verifiedVolume: string, thresholdBps = 1000): Reading => ({
  reportId: `report-${++n}`,
  expectedVolume: '100.000',
  verifiedVolume,
  thresholdBps,
  evaluation: evaluateShortfall({ expectedVolume: '100.000', verifiedVolume, thresholdBps }),
});
const raised = (verified = '80') =>
  RiskAlert.raise({
    tenantId: 't',
    transactionId: 'tx-alpha',
    rule: 'procurement_shortfall',
    reading: reading(verified),
    now: T0,
  });
const code = (fn: () => unknown) => {
  try {
    fn();
  } catch (e) {
    if (e instanceof ApiException) return e.code;
    throw e;
  }
  throw new Error('expected a refusal');
};
const events = (a: RiskAlert) => a.pullDomainEvents().map((e) => e.getEventName());

describe('RiskAlert', () => {
  it("is raised open by Alpha's 20% shortfall, as high, with its first observation", () => {
    const a = raised('80');
    expect(a.toSnapshot()).toMatchObject({ status: 'open', severity: 'high', thresholdBps: 1000 });
    expect(a.newObservations().map((o) => [o.shortfallBps, o.severity])).toEqual([[2000, 'high']]);
    expect(events(a)).toEqual(['alert.raised']);
  });

  it('is raised only by a breach', () => {
    expect(() => raised('90')).toThrow(/only by a breach/);
  });

  it('follows a later report that is still short, keeping every reading', () => {
    const a = raised('80');
    a.observe(reading('85'), at(1));
    expect(a.toSnapshot()).toMatchObject({ status: 'open', severity: 'medium' });
    expect(a.newObservations().map((o) => o.shortfallBps)).toEqual([2000, 1500]);
    expect(events(a)).toEqual(['alert.raised', 'alert.observed']);
  });

  it('is CLEARED, not resolved, when a report is back within the threshold', () => {
    const a = raised('80');
    a.observe(reading('95'), at(1));
    const s = a.toSnapshot();
    expect(s).toMatchObject({ status: 'cleared', clearedAt: at(1), resolvedAt: null, severity: 'high' });
    expect(a.newObservations()[1]).toMatchObject({ shortfallBps: 500, severity: null });
    expect(events(a)).toEqual(['alert.raised', 'alert.cleared']);
  });

  it('reopens when a breach follows a clearing, and stays cleared on another good report', () => {
    const a = raised('80');
    a.observe(reading('95'), at(1));
    a.observe(reading('100'), at(2));
    expect(a.status).toBe('cleared');
    a.observe(reading('70'), at(3));
    expect(a.toSnapshot()).toMatchObject({
      status: 'open',
      severity: 'high',
      clearedAt: null,
      clearedByReportId: null,
    });
    expect(events(a)).toEqual(['alert.raised', 'alert.cleared', 'alert.reopened']);
  });

  it('keeps an acknowledged alert acknowledged while it stays in breach', () => {
    const a = raised('80');
    a.acknowledge('user-verifier', '  Calling the investee  ', at(1));
    a.observe(reading('85'), at(2));
    expect(a.toSnapshot()).toMatchObject({
      status: 'acknowledged',
      acknowledgedNote: 'Calling the investee',
    });
  });

  it('is acknowledged only while open', () => {
    const a = raised('80');
    a.acknowledge('user-verifier', null, at(1));
    expect(code(() => a.acknowledge('user-admin', null, at(2)))).toBe('alert_not_open');
    a.observe(reading('95'), at(3));
    expect(code(() => a.acknowledge('user-admin', null, at(4)))).toBe('alert_not_open');
  });

  it('is resolved by a person with a reason, from any unresolved state, and never changes again', () => {
    for (const before of ['open', 'acknowledged', 'cleared'] as const) {
      const a = raised('80');
      if (before === 'acknowledged') a.acknowledge('u', null, at(1));
      if (before === 'cleared') a.observe(reading('95'), at(1));
      expect(code(() => a.resolve('user-admin', '   ', at(2)))).toBe('validation_failed');
      a.resolve('user-admin', 'Remaining 20 t delivered; confirmed on site.', at(2));
      expect(a.toSnapshot()).toMatchObject({
        status: 'resolved',
        resolvedByUserId: 'user-admin',
        clearedAt: null,
      });
      expect(code(() => a.resolve('user-admin', 'again', at(3)))).toBe('alert_already_resolved');
      expect(() => a.observe(reading('70'), at(3))).toThrow(/never observed again/);
    }
  });

  it('round-trips through its snapshot with no pending observations or events', () => {
    const a = raised('80');
    const back = RiskAlert.fromPersistence(a.toSnapshot());
    expect(back.toSnapshot()).toEqual(a.toSnapshot());
    expect(back.newObservations()).toEqual([]);
    expect(back.pullDomainEvents()).toEqual([]);
  });
});

describe('alerts from other sources (ADR-032)', () => {
  const breach = (severity: 'medium' | 'high', perUnit = '60000000') => ({
    breached: true as const,
    rule: 'adverse_price' as const,
    severity,
    thresholdBps: 1000,
    milestoneId: null,
    title: 'Market price below projection',
    facts: { perUnit },
  });
  const priced = () =>
    RiskAlert.raiseFor({ tenantId: 't', transactionId: 'tx-horizon', condition: breach('medium'), now: T0 });
  const events = (a: RiskAlert) => a.pullDomainEvents().map((e) => e.getEventName());

  it('a manual alert carries who raised it, a title and the detail, and no threshold', () => {
    const a = RiskAlert.raiseManually({
      tenantId: 't',
      transactionId: 'tx-alpha',
      title: '  Warehouse roof damaged  ',
      detail: 'Seen on the site visit.',
      severity: 'high',
      byUserId: 'u-analyst',
      now: T0,
    });
    expect(a.toSnapshot()).toMatchObject({
      rule: 'manual',
      status: 'open',
      severity: 'high',
      title: 'Warehouse roof damaged',
      raisedByUserId: 'u-analyst',
      thresholdBps: null,
      raisedByReportId: null,
    });
    expect(events(a)).toEqual(['alert.raised']);
  });

  it('refuses a blank manual title or detail', () => {
    const blank = (title: string, detail: string) =>
      code(() =>
        RiskAlert.raiseManually({
          tenantId: 't',
          transactionId: 'x',
          title,
          detail,
          severity: 'medium',
          byUserId: 'u',
          now: T0,
        }),
      );
    expect(blank(' ', 'seen')).toBe('validation_failed');
    expect(blank('roof', ' ')).toBe('validation_failed');
  });

  it('a scheduled alert follows its condition: unchanged is silent, a new reading is observed', () => {
    const a = priced();
    a.pullDomainEvents();
    expect(a.follow(breach('medium'), at(1))).toBeNull();
    expect(a.pullDomainEvents()).toHaveLength(0);
    expect(a.follow(breach('high', '55000000'), at(2))).toBe('observed');
    expect(a.toSnapshot()).toMatchObject({
      severity: 'high',
      facts: { perUnit: '55000000' },
      status: 'open',
    });
    expect(events(a)).toEqual(['alert.observed']);
  });

  it('clears when the condition ends, and reopens if it returns before a person resolves it', () => {
    const a = priced();
    a.pullDomainEvents();
    expect(a.follow({ breached: false, facts: { perUnit: '71000000' } }, at(1))).toBe('cleared');
    expect(a.toSnapshot()).toMatchObject({ status: 'cleared', clearedAt: at(1), clearedByReportId: null });
    expect(a.follow({ breached: false, facts: { perUnit: '71000000' } }, at(2))).toBeNull();
    expect(a.follow(breach('medium'), at(3))).toBe('reopened');
    expect(a.toSnapshot()).toMatchObject({ status: 'open', clearedAt: null });
    expect(events(a)).toEqual(['alert.cleared', 'alert.reopened']);
  });

  it('keeps the acknowledgement through a new reading', () => {
    const a = priced();
    a.acknowledge('u-admin', 'watching', at(1));
    a.follow(breach('high', '50000000'), at(2));
    expect(a.toSnapshot().status).toBe('acknowledged');
  });

  it('a manual alert is never re-evaluated, and a shortfall never follows a scheduled reading', () => {
    const manual = RiskAlert.raiseManually({
      tenantId: 't',
      transactionId: 'x',
      title: 'a',
      detail: 'b',
      severity: 'medium',
      byUserId: 'u',
      now: T0,
    });
    expect(() => manual.follow(breach('medium'), at(1))).toThrow(/scheduled rule/);
    expect(() => raised().follow(breach('medium'), at(1))).toThrow(/scheduled rule/);
    expect(() => priced().observe(reading('70'), at(1))).toThrow(/shortfall/);
  });
});

describe('a cleared scheduled alert (review fix)', () => {
  it('keeps the reading that breached, not the one that cleared it', () => {
    const a = RiskAlert.raiseFor({
      tenantId: 't',
      transactionId: 'tx',
      condition: {
        breached: true,
        rule: 'milestone_overdue',
        severity: 'medium',
        thresholdBps: null,
        milestoneId: 'm1',
        title: 'Milestone overdue: Receipts',
        facts: { id: 'm1', dueDate: '2026-11-01' },
      },
      now: T0,
    });
    a.follow({ breached: false, facts: { id: 'm1', dueDate: '2027-03-01' } }, at(1));
    expect(a.toSnapshot()).toMatchObject({ status: 'cleared', facts: { dueDate: '2026-11-01' } });
  });
});
