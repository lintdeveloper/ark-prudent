import { describe, expect, it } from 'vitest';
import { lagosToday, milestoneDueDates } from './history';

describe('the history written on any day', () => {
  it.each(['2026-12-26', '2027-02-01', '2027-06-30', '2028-02-28'])(
    'keeps the milestones still to come upcoming when written on %s',
    (today) => {
      const due = milestoneDueDates(today);
      expect(due.procurement > today).toBe(true);
      expect(due.repayment > due.procurement).toBe(true);
    },
  );

  it('keeps the permit milestone overdue whenever it is written', () => {
    expect(milestoneDueDates('2026-12-26').permit < '2026-12-26').toBe(true);
    expect(milestoneDueDates('2030-01-01').permit).toBe('2026-12-20');
  });

  it("dates it by Lagos's calendar, an hour ahead of UTC", () => {
    expect(lagosToday(new Date('2026-12-31T22:59:59Z'))).toBe('2026-12-31');
    expect(lagosToday(new Date('2026-12-31T23:00:00Z'))).toBe('2027-01-01');
  });
});
