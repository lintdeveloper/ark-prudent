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
