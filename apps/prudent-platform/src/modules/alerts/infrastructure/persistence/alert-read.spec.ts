import { describe, expect, it } from 'vitest';
import { milestoneReading } from './alert-read';

const facts = {
  id: '0190f0b4-0000-7000-8000-000000000001',
  title: 'Receipts',
  kind: 'activity',
  dueDate: '2026-11-01',
};

describe('milestoneReading', () => {
  it('counts days overdue to today while the alert is open', () => {
    expect(milestoneReading(facts, null, '2026-11-11')?.daysOverdue).toBe(10);
  });

  it('stops counting when the alert cleared or was resolved', () => {
    expect(milestoneReading(facts, new Date('2026-11-04T09:00:00Z'), '2027-02-01')?.daysOverdue).toBe(3);
  });

  it('is never negative', () => {
    expect(milestoneReading(facts, null, '2026-10-20')?.daysOverdue).toBe(0);
  });
});
