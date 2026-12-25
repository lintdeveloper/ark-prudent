import { describe, expect, it } from 'vitest';
import { type FxBook, type SeriesRow, toPricePoint } from './market-read';

const series = (over: Partial<SeriesRow>): SeriesRow => ({
  code: 'x',
  kind: 'commodity',
  commodity: 'Soybeans',
  description: 'd',
  sourceName: 'S',
  sourceUrl: 'https://s',
  licenceNote: 'l',
  origin: 'market',
  currency: 'USD',
  unit: 'tonne',
  cadence: 'monthly',
  staleAfterDays: 45,
  priority: 1,
  basis: 'direct',
  basisNote: 'n',
  lastAttemptAt: null,
  lastSuccessAt: null,
  lastError: null,
  consecutiveFailures: 0,
  ...over,
});
const obs = (period: string, value: string) => ({
  period,
  value,
  revision: 1,
  retrievedAt: new Date('2026-12-25T00:00:00Z'),
  retrievedFrom: 'snapshot' as const,
});
const fx = series({
  code: 'cbn-usd-ngn',
  kind: 'fx',
  commodity: 'USD',
  currency: 'NGN',
  unit: 'USD',
  cadence: 'daily',
  staleAfterDays: 4,
});
const book = (rates: [string, string][]): FxBook => ({
  series: [{ row: fx, observations: rates.map(([p, v]) => obs(p, v)) }],
});
const soy = series({ code: 'imf-soybeans' });

describe('toPricePoint', () => {
  it('converts at the period average, current while the price is', () => {
    const p = toPricePoint(
      soy,
      obs('2026-11-01', '400'),
      book([
        ['2026-11-02', '1300'],
        ['2026-11-30', '1400'],
      ]),
      '2026-12-10',
    );
    expect(p).toMatchObject({
      perUnit: { num: 400_000_000n * 1_350_000_000n, den: 10n ** 12n },
      price: {
        conversion: { rate: '1350.000000', rateMethod: 'period_average', rateDays: 2, rateStale: false },
        freshness: { status: 'current' },
      },
    });
  });

  it('marks the price stale when the only rate is an old one from before its period', () => {
    // A January price, but the last rate is from 24 December: 38 days before the period's end.
    const p = toPricePoint(soy, obs('2027-01-01', '400'), book([['2026-12-24', '1396.96']]), '2027-02-05');
    expect(p).toMatchObject({
      price: {
        conversion: { rateMethod: 'latest_on_or_before', rateTo: '2026-12-24', rateStale: true },
        freshness: { status: 'stale' },
      },
    });
  });

  it('accepts a recent earlier rate within the FX window (a daily price on a holiday)', () => {
    const daily = series({ code: 'd', cadence: 'daily', staleAfterDays: 2 });
    const p = toPricePoint(daily, obs('2026-12-26', '400'), book([['2026-12-24', '1396.96']]), '2026-12-26');
    expect(p).toMatchObject({
      price: { conversion: { rateStale: false }, freshness: { status: 'current' } },
    });
  });

  it('has no price at all without any rate', () => {
    expect(toPricePoint(soy, obs('2026-11-01', '400'), book([]), '2026-12-10')).toEqual({
      unavailable: 'no_fx_rate',
    });
  });
});
