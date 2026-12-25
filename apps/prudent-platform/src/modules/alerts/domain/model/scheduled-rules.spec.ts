import { describe, expect, it } from 'vitest';
import { judgeMilestone, judgePrice } from './scheduled-rules';

// Horizon soybeans in the sample book: projected ₦720,000/t, paid ₦600,000/t, threshold 10%.
const price = (perUnit: bigint | null, over: Partial<Parameters<typeof judgePrice>[0]> = {}) =>
  judgePrice({
    perUnit,
    origin: 'market',
    freshness: 'current',
    seriesCode: 'WB-SOYBEANS',
    period: '2026-11-01',
    projectedSalePrice: 72_000_000n,
    procurementPrice: 60_000_000n,
    priceVsProjectedBps: null,
    priceVsProcurementBps: null,
    thresholdBps: 1000,
    ...over,
  });

describe('judgePrice', () => {
  it('treats "more than the threshold" strictly, on exact kobo', () => {
    expect(price(64_800_000n)).toMatchObject({ breached: false }); // exactly 10% below
    expect(price(64_799_999n)).toMatchObject({ breached: true, rule: 'adverse_price', severity: 'medium' });
  });

  it('is high from twice the threshold', () => {
    // 20% below projection is still above the ₦600,000 paid, so only the doubling makes it high.
    expect(price(57_600_001n, { procurementPrice: 50_000_000n })).toMatchObject({ severity: 'medium' });
    expect(price(57_600_000n, { procurementPrice: 50_000_000n })).toMatchObject({ severity: 'high' });
  });

  it('is high once the price is below what was paid, even inside twice the threshold', () => {
    expect(price(59_999_999n, { procurementPrice: 60_000_000n, thresholdBps: 1500 })).toMatchObject({
      breached: true,
      severity: 'high',
    });
    expect(price(60_000_000n, { procurementPrice: 60_000_000n, thresholdBps: 1500 })).toMatchObject({
      severity: 'medium',
    });
  });

  it('never judges a simulated, stale or missing price', () => {
    expect(price(1n, { origin: 'simulated' })).toEqual({ unjudged: 'simulated' });
    expect(price(1n, { freshness: 'stale' })).toEqual({ unjudged: 'stale' });
    expect(price(null)).toEqual({ unjudged: 'no_price' });
  });

  it('accepts a derived price (an index applied to the start price)', () => {
    expect(price(1n, { origin: 'derived' })).toMatchObject({ breached: true });
  });
});

describe('judgeMilestone', () => {
  const m = (status: 'upcoming' | 'overdue' | 'achieved' | 'cancelled', kind = 'activity') =>
    judgeMilestone({
      id: '0190f0b4-0000-7000-8000-000000000001',
      title: 'Warehouse audit',
      kind,
      dueDate: '2026-12-01',
      status,
    });

  it('raises for an overdue milestone, high when it is a repayment', () => {
    expect(m('overdue')).toMatchObject({
      breached: true,
      severity: 'medium',
      milestoneId: expect.any(String) as unknown,
    });
    expect(m('overdue', 'repayment')).toMatchObject({ severity: 'high' });
  });

  it('clears once the milestone is met, cancelled or moved into the future', () => {
    for (const s of ['achieved', 'cancelled', 'upcoming'] as const)
      expect(m(s)).toMatchObject({ breached: false });
  });
});
