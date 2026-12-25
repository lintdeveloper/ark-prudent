import type { MarketPrice, TransactionMarket } from '@ark-prudent/contracts';
import { divRound, koboToMicros, microsToKobo } from '@ark-prudent/market-data';

/** One price, already in NAIRA MICROS per unit, with everything needed to say where it came from. */
export interface PricePoint {
  period: string;
  perUnitMicros: bigint;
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
    return { perUnit: microsToKobo(latest.perUnitMicros), price: { ...latest.price, derivation: null } };
  const start = input.start;
  if (!start || start.perUnitMicros === 0n) return null;
  const startKobo = microsToKobo(start.perUnitMicros);
  const latestKobo = microsToKobo(latest.perUnitMicros);
  return {
    perUnit: pointKobo(input, latest),
    price: {
      ...latest.price,
      origin: latest.price.origin === 'simulated' ? 'simulated' : 'derived',
      derivation: {
        method: 'benchmark_index',
        benchmarkStart: { period: start.period, perUnit: startKobo.toString() },
        benchmarkLatest: { period: latest.period, perUnit: latestKobo.toString() },
        changeBps: bps(latest.perUnitMicros - start.perUnitMicros, start.perUnitMicros)!,
      },
    },
  };
}

/** A point's price in kobo per unit: the series price, or the deal price indexed to the benchmark. */
function pointKobo(input: ValuationInput, p: PricePoint): bigint {
  if (input.basis === 'direct') return microsToKobo(p.perUnitMicros);
  const start = input.start!;
  return microsToKobo(
    divRound(koboToMicros(input.transaction.procurementPrice) * p.perUnitMicros, start.perUnitMicros),
  );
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
