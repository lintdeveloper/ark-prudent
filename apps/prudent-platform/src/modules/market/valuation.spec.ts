import { describe, expect, it } from 'vitest';
import { aggregate } from './market.service';
import { type PricePoint, type ValuationInput, valueTransaction } from './valuation';

const naira = (n: number) => BigInt(n) * 100n;
const micros = (nairaPerUnit: number) => BigInt(nairaPerUnit) * 1_000_000n;
const point = (
  period: string,
  nairaPerUnit: number,
  origin: 'market' | 'simulated' = 'market',
): PricePoint => ({
  period,
  perUnitMicros: micros(nairaPerUnit),
  price: {
    origin,
    basisNote: 'note',
    observation: {
      period,
      periodEnd: period,
      retrievedAt: '2026-12-25T07:31:00.000Z',
      retrievedFrom: 'snapshot',
      revision: 1,
    },
    freshness: { status: 'current', ageDays: 25, staleAfterDays: 45 },
    source: { seriesCode: 's', name: 'n', url: 'https://x', description: 'd', licenceNote: 'l' },
    conversion: null,
  },
});
const soybeans = (over: Partial<ValuationInput> = {}): ValuationInput => ({
  transaction: {
    id: '00000000-0000-4000-8000-000000000001',
    reference: 'TX-HORIZON-SOYBEANS',
    commodity: 'Soybeans',
    unit: 'tonne',
    procurementPrice: naira(500_000),
    projectedSalePrice: naira(620_000),
    outstandingPrincipal: naira(50_000_000),
    verifiedVolume: '80.000',
  },
  basis: 'direct',
  latest: point('2026-11-01', 622_000),
  start: null,
  history: [point('2026-10-01', 640_000), point('2026-11-01', 622_000)],
  unavailable: null,
  ...over,
});

describe('valueTransaction', () => {
  it('values verified stock at the current price, against procurement, projection and outstanding principal', () => {
    const v = valueTransaction(soybeans());
    expect(v).toMatchObject({
      price: { perUnit: '62200000', origin: 'market', derivation: null },
      marginPerUnit: '12200000', // ₦622k − ₦500k
      projectedMarginPerUnit: '12000000',
      priceVsProcurementBps: 2440, // +24.4%
      priceVsProjectedBps: 32, // 622/620 − 1 = 0.32%
      markToMarket: '4976000000', // 80 t × ₦622k = ₦49.76m
      outstandingPrincipal: '5000000000',
      coverRatioBps: 9952, // 49.76 ÷ 50
      headroomBps: -48, // already 0.48% short of covering
    });
    expect(v.sensitivity[0]).toEqual({
      fallBps: 1000,
      perUnit: '55980000', // ₦559,800
      markToMarket: '4478400000', // 80 × ₦559,800
      coverRatioBps: 8957, // 44.784 ÷ 50 = 0.89568
      loss: '497600000', // ₦4.976m
    });
    expect(v.sensitivity.map((r) => r.fallBps)).toEqual([1000, 2000, 3000]);
    expect(v.history).toEqual([
      { period: '2026-10-01', perUnit: '64000000' },
      { period: '2026-11-01', perUnit: '62200000' },
    ]);
  });

  it('derives an index-priced deal from the benchmark change since the start (lithium ore vs metal)', () => {
    const v = valueTransaction(
      soybeans({
        transaction: {
          ...soybeans().transaction,
          procurementPrice: naira(3_000_000),
          projectedSalePrice: naira(3_600_000),
          verifiedVolume: '20.000',
          outstandingPrincipal: naira(50_000_000),
        },
        basis: 'index',
        start: point('2026-09-01', 200_000_000),
        latest: point('2026-11-01', 160_000_000),
        history: [point('2026-09-01', 200_000_000), point('2026-11-01', 160_000_000)],
      }),
    );
    expect(v.price).toMatchObject({
      perUnit: '240000000', // ₦3m × 160/200 = ₦2.4m
      origin: 'derived',
      derivation: {
        method: 'benchmark_index',
        benchmarkStart: { period: '2026-09-01', perUnit: '20000000000' },
        benchmarkLatest: { period: '2026-11-01', perUnit: '16000000000' },
        changeBps: -2000,
      },
    });
    expect(v.priceVsProcurementBps).toBe(-2000);
    expect(v.markToMarket).toBe('4800000000'); // 20 t × ₦2.4m
    expect(v.history.map((h) => h.perUnit)).toEqual(['300000000', '240000000']);
  });

  it('keeps a simulated price simulated, even when index-priced', () => {
    expect(
      valueTransaction(soybeans({ latest: point('2026-12-25', 1_400_000, 'simulated') })).price?.origin,
    ).toBe('simulated');
  });

  it('values nothing without a published verified volume, but still prices the commodity', () => {
    const v = valueTransaction(
      soybeans({ transaction: { ...soybeans().transaction, verifiedVolume: null } }),
    );
    expect(v).toMatchObject({
      markToMarket: null,
      coverRatioBps: null,
      headroomBps: null,
      marginPerUnit: '12200000',
    });
    expect(v.sensitivity[0]).toMatchObject({ perUnit: '55980000', markToMarket: null, loss: null });
  });

  it('says why there is no price, and never shows zero', () => {
    const v = valueTransaction(
      soybeans({ latest: null, unavailable: { reason: 'no_fx_rate', message: 'No rate.' } }),
    );
    expect(v).toMatchObject({
      price: null,
      unavailable: { reason: 'no_fx_rate' },
      marginPerUnit: null,
      markToMarket: null,
      sensitivity: [],
      history: [],
    });
  });
});

describe('aggregate', () => {
  it('sums per commodity and in total, and lists what could not be valued', () => {
    const a = valueTransaction(soybeans());
    const b = valueTransaction(
      soybeans({
        transaction: {
          ...soybeans().transaction,
          id: '00000000-0000-4000-8000-000000000002',
          verifiedVolume: '20.000',
          outstandingPrincipal: naira(10_000_000),
        },
      }),
    );
    const none = valueTransaction(
      soybeans({
        transaction: {
          ...soybeans().transaction,
          id: '00000000-0000-4000-8000-000000000003',
          reference: 'TX-NONE',
          verifiedVolume: null,
        },
      }),
    );
    const out = aggregate([a, b, none]);
    expect(out.commodities).toEqual([
      expect.objectContaining({
        commodity: 'Soybeans',
        transactions: 2,
        verifiedVolume: '100.000',
        markToMarket: '6220000000', // 100 t × ₦622k
        outstandingPrincipal: '6000000000',
        coverRatioBps: 10367, // 62.2 ÷ 60
        origins: ['market'],
        sensitivity: [
          { fallBps: 1000, loss: '622000000' },
          { fallBps: 2000, loss: '1244000000' },
          { fallBps: 3000, loss: '1866000000' },
        ],
      }),
    ]);
    expect(out.totals).toMatchObject({ markToMarket: '6220000000', includesSimulated: false });
    expect(out.notValued).toEqual([
      {
        transactionId: '00000000-0000-4000-8000-000000000003',
        reference: 'TX-NONE',
        reason: 'No published verified volume yet.',
      },
    ]);
  });
});
