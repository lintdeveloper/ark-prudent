import type { MarketSeries, SeriesObservation } from '@ark-prudent/contracts';
import { Prisma, type Tx } from '@ark-prudent/database';
import { divRound, freshness, fromMicros, periodEnd, toMicros } from '@ark-prudent/market-data';

const MICROS = 1_000_000n;
const daysBetween = (from: string, to: string) =>
  Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000);
import { iso } from '../../../transactions/infrastructure/persistence/transaction-read';
import type { PricePoint } from '../../domain/valuation';

export type SeriesRow = {
  code: string;
  kind: 'commodity' | 'fx';
  commodity: string;
  description: string;
  sourceName: string;
  sourceUrl: string;
  licenceNote: string;
  origin: 'market' | 'simulated';
  currency: string;
  unit: string;
  cadence: 'daily' | 'monthly';
  staleAfterDays: number;
  priority: number;
  basis: 'direct' | 'index';
  basisNote: string;
  lastAttemptAt: Date | null;
  lastSuccessAt: Date | null;
  lastError: string | null;
  consecutiveFailures: number;
};

type ObservationRow = {
  period: string;
  value: string;
  revision: number;
  retrievedAt: Date;
  retrievedFrom: 'live' | 'snapshot' | 'generated';
};

export async function readSeries(tx: Tx): Promise<SeriesRow[]> {
  return tx.$queryRaw<SeriesRow[]>`
    SELECT code, kind, commodity, description, source_name AS "sourceName", source_url AS "sourceUrl",
           licence_note AS "licenceNote", origin, currency, unit, cadence, stale_after_days AS "staleAfterDays",
           priority, basis, basis_note AS "basisNote", last_attempt_at AS "lastAttemptAt",
           last_success_at AS "lastSuccessAt", last_error AS "lastError", consecutive_failures AS "consecutiveFailures"
      FROM price_series ORDER BY kind, commodity, priority, code`;
}

/** The latest revision of each period, oldest first. */
export async function readObservations(
  tx: Tx,
  code: string,
  range: { from?: string; to?: string } = {},
): Promise<ObservationRow[]> {
  const from = range.from ? Prisma.sql`AND period >= ${range.from}::date` : Prisma.empty;
  const to = range.to ? Prisma.sql`AND period <= ${range.to}::date` : Prisma.empty;
  return tx.$queryRaw<ObservationRow[]>`
    SELECT * FROM (
      SELECT DISTINCT ON (period) to_char(period, 'YYYY-MM-DD') AS period, value::text AS value, revision,
             retrieved_at AS "retrievedAt", retrieved_from AS "retrievedFrom"
        FROM price_observations
       WHERE series_code = ${code} ${from} ${to}
       ORDER BY period, revision DESC) latest
     ORDER BY period`;
}

export function toObservation(s: SeriesRow, o: ObservationRow): SeriesObservation {
  return {
    period: o.period,
    periodEnd: periodEnd(o.period, s.cadence),
    retrievedAt: iso(o.retrievedAt)!,
    retrievedFrom: o.retrievedFrom,
    revision: o.revision,
    value: fromMicros(toMicros(o.value)),
  };
}

export function toMarketSeries(
  s: SeriesRow,
  latest: ObservationRow | undefined,
  today: string,
): MarketSeries {
  return {
    code: s.code,
    kind: s.kind,
    commodity: s.commodity,
    description: s.description,
    origin: s.origin,
    currency: s.currency,
    unit: s.unit,
    cadence: s.cadence,
    source: { name: s.sourceName, url: s.sourceUrl, licenceNote: s.licenceNote },
    latest: latest
      ? {
          ...toObservation(s, latest),
          freshness: {
            ...pick(freshness(latest.period, s.cadence, s.staleAfterDays, today)),
            staleAfterDays: s.staleAfterDays,
          },
        }
      : null,
    fetch: {
      lastAttemptAt: iso(s.lastAttemptAt),
      lastSuccessAt: iso(s.lastSuccessAt),
      lastError: s.lastError,
      consecutiveFailures: s.consecutiveFailures,
    },
  };
}
const pick = (f: { status: 'current' | 'stale'; ageDays: number }) => ({
  status: f.status,
  ageDays: f.ageDays,
});

/** Every FX series' observations, by priority, loaded once per request. */
export interface FxBook {
  series: { row: SeriesRow; observations: ObservationRow[] }[];
}

export async function readFxBook(tx: Tx, series: SeriesRow[]): Promise<FxBook> {
  const fx = series.filter((s) => s.kind === 'fx' && s.commodity === 'USD' && s.currency === 'NGN');
  return {
    series: await Promise.all(
      fx.map(async (row) => ({ row, observations: await readObservations(tx, row.code) })),
    ),
  };
}

/**
 * Naira per US dollar for a price describing [from, to]: the mean of the daily rates in that
 * period from the highest-priority series that has any; otherwise the latest rate on or before
 * the period's end. Exact (micros), never floating point.
 */
export function rateFor(book: FxBook, from: string, to: string): ReturnType<typeof conversionOf> | null {
  for (const { row, observations } of book.series) {
    const inPeriod = observations.filter((o) => o.period >= from && o.period <= to);
    if (inPeriod.length === 0) continue;
    const sum = inPeriod.reduce((acc, o) => acc + toMicros(o.value), 0n);
    const micros = divRound(sum, BigInt(inPeriod.length));
    return conversionOf(
      row,
      micros,
      'period_average',
      inPeriod[0]!.period,
      inPeriod.at(-1)!.period,
      inPeriod.length,
    );
  }
  for (const { row, observations } of book.series) {
    const before = observations.filter((o) => o.period <= to).at(-1);
    if (before)
      return conversionOf(
        row,
        toMicros(before.value),
        'latest_on_or_before',
        before.period,
        before.period,
        1,
      );
  }
  return null;
}

function conversionOf(
  row: SeriesRow,
  micros: bigint,
  rateMethod: 'period_average' | 'latest_on_or_before',
  rateFrom: string,
  rateTo: string,
  rateDays: number,
) {
  return {
    micros,
    sourceValue: '',
    sourceCurrency: 'USD',
    rate: fromMicros(micros),
    rateMethod,
    rateFrom,
    rateTo,
    rateDays,
    rateSeriesCode: row.code,
    rateSourceName: row.sourceName,
    // A rate from outside the price's own period is only acceptable while it is within the FX
    // series' staleness window of the period's end; beyond that the price it converts is stale.
    rateStale: false,
    staleAfterDays: row.staleAfterDays,
  };
}

/** An observation as a naira price point, or why it cannot be one. */
export function toPricePoint(
  s: SeriesRow,
  o: ObservationRow,
  book: FxBook,
  today: string,
): PricePoint | { unavailable: 'no_fx_rate' } {
  const end = periodEnd(o.period, s.cadence);
  const valueMicros = toMicros(o.value);
  // Exact naira per unit as a fraction; rounded ONCE, to kobo, where it is used.
  let perUnit = { num: valueMicros, den: MICROS };
  let conversion = null;
  if (s.currency !== 'NGN') {
    const rate = s.currency === 'USD' ? rateFor(book, o.period, end) : null;
    if (!rate) return { unavailable: 'no_fx_rate' };
    const { micros, staleAfterDays: fxStaleAfter, ...rest } = rate;
    perUnit = { num: valueMicros * micros, den: MICROS * MICROS };
    conversion = {
      ...rest,
      rateStale: rate.rateMethod === 'latest_on_or_before' && daysBetween(rate.rateTo, end) > fxStaleAfter,
      sourceValue: fromMicros(valueMicros),
      sourceCurrency: s.currency,
    };
  }
  const own = freshness(o.period, s.cadence, s.staleAfterDays, today);
  return {
    period: o.period,
    perUnit,
    price: {
      origin: s.origin,
      basisNote: s.basisNote,
      observation: toObservation(s, o),
      freshness: {
        status: own.status === 'stale' || conversion?.rateStale ? 'stale' : 'current',
        ageDays: own.ageDays,
        staleAfterDays: s.staleAfterDays,
      },
      source: {
        seriesCode: s.code,
        name: s.sourceName,
        url: s.sourceUrl,
        description: s.description,
        licenceNote: s.licenceNote,
      },
      conversion,
    },
  };
}
