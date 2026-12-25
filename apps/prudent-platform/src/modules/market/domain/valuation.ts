import type { MarketExposure, MarketPrice, TransactionMarket } from '@ark-prudent/contracts';
import { divRound } from '@ark-prudent/market-data';

/** One price, in NAIRA per unit as an exact fraction, with everything needed to say where it came from. */
export interface PricePoint {
  period: string;
  perUnit: { num: bigint; den: bigint };
  price: Omit<MarketPrice, 'perUnit' | 'origin' | 'derivation'> & { origin: 'market' | 'simulated' };
}

export interface ValuationInput {
  transaction: {
    id: string;
    reference: string;
    commodity: string;
    unit: string;
    procurementPrice: bigint;
    projectedSalePrice: bigint;
    outstandingPrincipal: bigint;
    /** Thousandths of a unit, from the latest published report; null until one exists. */
    verifiedVolume: string | null;
  };
  /** 'direct': the series price IS the price. 'index': the deal price moves by the benchmark's change. */
  basis: 'direct' | 'index';
  latest: PricePoint | null;
  /** For 'index': the benchmark at the transaction's start. */
  start: PricePoint | null;
  history: PricePoint[];
  unavailable: TransactionMarket['unavailable'];
}

export const SENSITIVITY_FALLS_BPS = [1000, 2000, 3000] as const;

/**
 * Value a transaction at the current market price (ADR-028). Pure and exact: kobo and naira micros
 * as bigint, basis points as integers rounded half away from zero.
 */
export function valueTransaction(input: ValuationInput): TransactionMarket {
  const t = input.transaction;
  const base = {
    transactionId: t.id,
    reference: t.reference,
    commodity: t.commodity,
    unit: t.unit,
    currency: 'NGN' as const,
    procurementPrice: t.procurementPrice.toString(),
    projectedSalePrice: t.projectedSalePrice.toString(),
    projectedMarginPerUnit: (t.projectedSalePrice - t.procurementPrice).toString(),
    verifiedVolume: t.verifiedVolume,
    outstandingPrincipal: t.outstandingPrincipal.toString(),
  };
  const priced = input.unavailable ? null : price(input);
  if (!priced)
    return {
      ...base,
      price: null,
      unavailable: input.unavailable ?? { reason: 'no_observations', message: 'No price is available yet.' },
      marginPerUnit: null,
      priceVsProcurementBps: null,
      priceVsProjectedBps: null,
      markToMarket: null,
      coverRatioBps: null,
      headroomBps: null,
      sensitivity: [],
      history: [],
    };

  const perUnit = priced.perUnit;
  const mtm = markToMarket(t.verifiedVolume, perUnit);
  return {
    ...base,
    price: { ...priced.price, perUnit: perUnit.toString() },
    unavailable: null,
    marginPerUnit: (perUnit - t.procurementPrice).toString(),
    priceVsProcurementBps: bps(perUnit - t.procurementPrice, t.procurementPrice),
    priceVsProjectedBps: bps(perUnit - t.projectedSalePrice, t.projectedSalePrice),
    markToMarket: mtm?.toString() ?? null,
    coverRatioBps: mtm === null ? null : bps(mtm, t.outstandingPrincipal),
    // The fall at which the stock's value equals the outstanding principal: 1 − outstanding ÷ value.
    headroomBps: mtm === null || mtm === 0n ? null : bps(mtm - t.outstandingPrincipal, mtm),
    sensitivity: SENSITIVITY_FALLS_BPS.map((fallBps) => {
      const fallen = scale(perUnit, 10_000n - BigInt(fallBps));
      const fallenMtm = markToMarket(t.verifiedVolume, fallen);
      return {
        fallBps,
        perUnit: fallen.toString(),
        markToMarket: fallenMtm?.toString() ?? null,
        coverRatioBps: fallenMtm === null ? null : bps(fallenMtm, t.outstandingPrincipal),
        loss: mtm === null || fallenMtm === null ? null : (mtm - fallenMtm).toString(),
      };
    }),
    history: input.history.map((p) => ({ period: p.period, perUnit: pointKobo(input, p).toString() })),
  };
}

function price(input: ValuationInput): { perUnit: bigint; price: Omit<MarketPrice, 'perUnit'> } | null {
  const latest = input.latest;
  if (!latest) return null;
  if (input.basis === 'direct')
    return { perUnit: kobo(latest), price: { ...latest.price, derivation: null } };
  const start = input.start;
  if (!start || start.perUnit.num === 0n) return null;
  const startKobo = kobo(start);
  const latestKobo = kobo(latest);
  return {
    perUnit: pointKobo(input, latest),
    price: {
      ...latest.price,
      origin: latest.price.origin === 'simulated' ? 'simulated' : 'derived',
      derivation: {
        method: 'benchmark_index',
        benchmarkStart: { period: start.period, perUnit: startKobo.toString() },
        benchmarkLatest: { period: latest.period, perUnit: latestKobo.toString() },
        changeBps: Number(
          divRound(
            (latest.perUnit.num * start.perUnit.den - start.perUnit.num * latest.perUnit.den) * 10_000n,
            start.perUnit.num * latest.perUnit.den,
          ),
        ),
      },
    },
  };
}

/** A point's price in kobo per unit: the series price, or the deal price indexed to the benchmark. */
function pointKobo(input: ValuationInput, p: PricePoint): bigint {
  if (input.basis === 'direct') return kobo(p);
  const s = input.start!.perUnit;
  // procurement × (p ÷ start), one division, one rounding.
  return divRound(input.transaction.procurementPrice * p.perUnit.num * s.den, s.num * p.perUnit.den);
}

/** Verified thousandths × kobo per unit ÷ 1000. */
function markToMarket(volume: string | null, perUnit: bigint): bigint | null {
  if (volume === null) return null;
  const match = /^(\d+)(?:\.(\d{1,3}))?$/.exec(volume);
  if (!match) throw new RangeError(`not a volume: ${volume}`);
  const thousandths = BigInt(match[1]!) * 1000n + BigInt((match[2] ?? '').padEnd(3, '0'));
  return divRound(thousandths * perUnit, 1000n);
}

const scale = (kobo: bigint, factorBps: bigint): bigint => divRound(kobo * factorBps, 10_000n);
const bps = (part: bigint, whole: bigint): number | null =>
  whole === 0n ? null : Number(divRound(part * 10_000n, whole));

/** Kobo per unit from the exact naira fraction: the only rounding on the price path. */
const kobo = (p: PricePoint): bigint => divRound(p.perUnit.num * 100n, p.perUnit.den);

/**
 * The benchmark point an index-priced deal is measured from, or the true reason there is none: a
 * benchmark that exists but cannot be converted is a missing RATE, not a missing benchmark, and a
 * zero benchmark cannot be divided by.
 */
export function indexStart(
  start: PricePoint | { unavailable: 'no_fx_rate' } | null,
): PricePoint | { reason: 'no_fx_rate' | 'no_start_benchmark' } {
  if (start && 'unavailable' in start) return { reason: 'no_fx_rate' };
  if (!start || start.perUnit.num === 0n) return { reason: 'no_start_benchmark' };
  return start;
}

/** Sum per commodity and in total, over the transactions that could be valued. */
export function aggregate(valued: TransactionMarket[]): MarketExposure {
  const notValued: MarketExposure['notValued'] = [];
  const groups = new Map<string, TransactionMarket[]>();
  for (const v of valued) {
    if (v.markToMarket === null) {
      notValued.push({
        transactionId: v.transactionId,
        reference: v.reference,
        reason: v.unavailable?.message ?? 'No published verified volume yet.',
      });
      continue;
    }
    // The same normalisation pricing uses, so one series never splits into two exposure rows.
    const key = `${v.commodity.trim().toLowerCase()}|${v.unit.trim().toLowerCase()}`;
    groups.set(key, [...(groups.get(key) ?? []), v]);
  }
  const sum = (xs: (string | null)[]) => xs.reduce((a, x) => a + BigInt(x ?? '0'), 0n);
  const thousandths = (v: string) => {
    const [w, f = ''] = v.split('.');
    return BigInt(w!) * 1000n + BigInt(f.padEnd(3, '0').slice(0, 3));
  };
  const cover = (mtm: bigint, out: bigint) =>
    out === 0n ? null : Number((mtm * 10_000n * 2n + out) / (2n * out));
  const lossAt = (xs: TransactionMarket[], fallBps: number) =>
    sum(xs.map((x) => x.sensitivity.find((r) => r.fallBps === fallBps)?.loss ?? null));

  const commodities = [...groups.values()].map((xs) => {
    const mtm = sum(xs.map((x) => x.markToMarket));
    const out = sum(xs.map((x) => x.outstandingPrincipal));
    const volume = xs.reduce((a, x) => a + thousandths(x.verifiedVolume!), 0n);
    return {
      commodity: xs[0]!.commodity,
      unit: xs[0]!.unit,
      transactions: xs.length,
      verifiedVolume: `${volume / 1000n}.${String(volume % 1000n).padStart(3, '0')}`,
      markToMarket: mtm.toString(),
      outstandingPrincipal: out.toString(),
      coverRatioBps: cover(mtm, out),
      origins: [...new Set(xs.map((x) => x.price!.origin))],
      anyStale: xs.some((x) => x.price!.freshness.status === 'stale'),
      sensitivity: SENSITIVITY_FALLS_BPS.map((fallBps) => ({
        fallBps,
        loss: lossAt(xs, fallBps).toString(),
      })),
    };
  });
  const all = [...groups.values()].flat();
  const mtm = sum(all.map((x) => x.markToMarket));
  const out = sum(all.map((x) => x.outstandingPrincipal));
  return {
    currency: 'NGN',
    commodities,
    totals: {
      markToMarket: mtm.toString(),
      outstandingPrincipal: out.toString(),
      coverRatioBps: cover(mtm, out),
      includesSimulated: all.some((x) => x.price!.origin === 'simulated'),
      sensitivity: SENSITIVITY_FALLS_BPS.map((fallBps) => ({
        fallBps,
        loss: lossAt(all, fallBps).toString(),
      })),
    },
    notValued,
  };
}
