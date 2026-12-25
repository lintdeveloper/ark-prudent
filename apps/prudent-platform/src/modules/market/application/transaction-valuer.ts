import type { TransactionMarket } from '@ark-prudent/contracts';
import type { Tx } from '@ark-prudent/database';
import type { TransactionView } from '../../transactions/infrastructure/persistence/transaction-read';
import { type PricePoint, indexStart, valueTransaction } from '../domain/valuation';
import {
  type SeriesRow,
  readFxBook,
  readObservations,
  readSeries,
  toPricePoint,
} from '../infrastructure/persistence/market-read';

const HISTORY_POINTS = { monthly: 12, daily: 90 } as const;

/** What "today" is when judging freshness: the UTC calendar date. */
export const todayUtc = (): string => new Date().toISOString().slice(0, 10);

/**
 * Loads the reference data once (series, FX book, observations on demand) and returns a function
 * that values one transaction against it, so valuing a whole book reads each series once.
 */
export async function loadValuer(
  tx: Tx,
  today: string,
): Promise<(t: TransactionView) => Promise<TransactionMarket>> {
  const series = await readSeries(tx);
  const book = await readFxBook(tx, series);
  const cache = new Map<string, Awaited<ReturnType<typeof readObservations>>>();
  const observationsOf = async (code: string) => {
    if (!cache.has(code)) cache.set(code, await readObservations(tx, code));
    return cache.get(code)!;
  };

  return async (t) => {
    const input = {
      transaction: {
        id: t.id,
        reference: t.reference,
        commodity: t.commodity,
        unit: t.unit,
        procurementPrice: BigInt(t.procurementPrice),
        projectedSalePrice: BigInt(t.projectedSalePrice),
        outstandingPrincipal: BigInt(t.outstandingPrincipal),
        verifiedVolume: t.verified?.verifiedVolume ?? null,
      },
      basis: 'direct' as 'direct' | 'index',
      latest: null as PricePoint | null,
      start: null as PricePoint | null,
      history: [] as PricePoint[],
      unavailable: null as TransactionMarket['unavailable'],
    };
    const s = seriesFor(series, t.commodity);
    if (!s) return valueTransaction({ ...input, unavailable: unavailable('no_series', t.commodity) });
    input.basis = s.basis;
    if (s.unit.toLowerCase() !== t.unit.toLowerCase())
      return valueTransaction({
        ...input,
        unavailable: unavailable('unit_mismatch', `${s.unit} vs ${t.unit}`),
      });
    const observations = await observationsOf(s.code);
    if (observations.length === 0)
      return valueTransaction({ ...input, unavailable: unavailable('no_observations', s.code) });

    const point = (o: (typeof observations)[number]) => toPricePoint(s, o, book, today);
    const latest = point(observations.at(-1)!);
    if ('unavailable' in latest)
      return valueTransaction({ ...input, unavailable: unavailable('no_fx_rate', s.code) });
    input.latest = latest;
    if (s.basis === 'index') {
      const atStart = observations.filter((o) => o.period <= t.startDate).at(-1);
      const start = indexStart(atStart ? point(atStart) : null);
      if ('reason' in start)
        return valueTransaction({
          ...input,
          unavailable: unavailable(start.reason, start.reason === 'no_fx_rate' ? s.code : t.startDate),
        });
      input.start = start;
    }
    input.history = observations
      .slice(-HISTORY_POINTS[s.cadence])
      .map(point)
      .filter((p): p is PricePoint => !('unavailable' in p));
    return valueTransaction(input);
  };
}

/** The series that prices a commodity: same name, commodity kind, lowest priority number. */
function seriesFor(series: SeriesRow[], commodity: string): SeriesRow | undefined {
  return series
    .filter((s) => s.kind === 'commodity' && s.commodity.toLowerCase() === commodity.trim().toLowerCase())
    .sort((a, b) => a.priority - b.priority)[0];
}

const MESSAGES = {
  no_series: (x: string) => `No price series covers ${x}.`,
  unit_mismatch: (x: string) => `The price series and the transaction use different units (${x}).`,
  no_observations: (x: string) => `The price series ${x} has no observations yet.`,
  no_fx_rate: () => 'No exchange rate is available to convert the price to naira.',
  no_start_benchmark: (x: string) => `No benchmark price exists for the transaction's start (${x}).`,
} as const;
const unavailable = (reason: keyof typeof MESSAGES, detail: string) => ({
  reason,
  message: MESSAGES[reason](detail),
});
