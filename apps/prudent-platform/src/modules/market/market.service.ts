import { Injectable } from '@nestjs/common';
import type { ActorContext } from '@ark-prudent/auth';
import type {
  MarketExposure,
  MarketSeries,
  SeriesObservation,
  TransactionMarket,
} from '@ark-prudent/contracts';
import type { Tx } from '@ark-prudent/database';
import { ApiException } from '../../infrastructure/api-exception';
import type { Member } from '../organizations/domain/membership';
import { MembershipService } from '../organizations/membership.service';
import { type TransactionView, readTransactions } from '../transactions/transaction-read';
import {
  type SeriesRow,
  readFxBook,
  readObservations,
  readSeries,
  toMarketSeries,
  toObservation,
  toPricePoint,
} from './market-read';
import { type PricePoint, SENSITIVITY_FALLS_BPS, indexStart, valueTransaction } from './valuation';

const HISTORY_POINTS = { monthly: 12, daily: 90 } as const;

/**
 * Market prices and what they mean for each transaction (ADR-028). Prices are global reference
 * data, readable by every signed-in role; the valuation of a transaction follows the transaction's
 * own visibility, so nobody values a deal they cannot see.
 */
@Injectable()
export class MarketService {
  constructor(private readonly membership: MembershipService) {}

  /** Injected for tests: what "today" is when judging freshness. */
  protected today(): string {
    return new Date().toISOString().slice(0, 10);
  }

  listSeries(actor: ActorContext): Promise<MarketSeries[]> {
    return this.membership.asMember(actor, async (tx) => {
      const today = this.today();
      return Promise.all(
        (await readSeries(tx)).map(async (s) =>
          toMarketSeries(s, (await readObservations(tx, s.code)).at(-1), today),
        ),
      );
    });
  }

  observations(
    actor: ActorContext,
    code: string,
    range: { from?: string; to?: string },
  ): Promise<SeriesObservation[]> {
    return this.membership.asMember(actor, async (tx) => {
      const series = (await readSeries(tx)).find((s) => s.code === code);
      if (!series) throw new ApiException('not_found', { message: 'Price series not found.' });
      return (await readObservations(tx, code, range)).map((o) => toObservation(series, o));
    });
  }

  transactionMarket(actor: ActorContext, id: string): Promise<TransactionMarket> {
    return this.membership.asMember(actor, async (tx, { member }) => {
      const [transaction] = await readTransactions(tx, member, id);
      if (!transaction) throw new ApiException('not_found', { message: 'Transaction not found.' });
      return (await this.valuer(tx))(transaction);
    });
  }

  exposure(actor: ActorContext): Promise<MarketExposure> {
    return this.membership.asMember(actor, async (tx, { member }) =>
      aggregate(await this.valueAll(tx, member)),
    );
  }

  private async valueAll(tx: Tx, member: Member): Promise<TransactionMarket[]> {
    const value = await this.valuer(tx);
    return Promise.all((await readTransactions(tx, member)).map(value));
  }

  /** Loads the reference data once and returns a function that values one transaction. */
  private async valuer(tx: Tx): Promise<(t: TransactionView) => Promise<TransactionMarket>> {
    const today = this.today();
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
