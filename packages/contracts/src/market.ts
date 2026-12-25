import { z } from 'zod';

/**
 * Market prices (ADR-028). Every price carries where it came from, what exactly it measures, the
 * period it describes, when we obtained it, and whether it is market data, DERIVED from a market
 * benchmark, or SIMULATED. `origin` is always present; nothing defaults it.
 */
export const PRICE_ORIGINS = ['market', 'derived', 'simulated'] as const;
export type PriceOrigin = (typeof PRICE_ORIGINS)[number];
export const FRESHNESS = ['current', 'stale'] as const;
const Timestamp = z.string();
const IsoDate = z.iso.date();
/** Decimal string, as the source reported it (normalised to six places). */
const Decimal = z.string();
/** Kobo, as a string (ADR-024). */
const Kobo = z.string();

export const FreshnessSchema = z.object({
  status: z.enum(FRESHNESS),
  /** Whole days from the end of the period the value describes to today. */
  ageDays: z.number().int(),
  /** The series is stale this many days after its period ends (its cadence, not a global TTL). */
  staleAfterDays: z.number().int(),
});

export const SeriesSourceSchema = z.object({
  seriesCode: z.string(),
  name: z.string(),
  url: z.string(),
  description: z.string(),
  licenceNote: z.string(),
});

export const ObservationRefSchema = z.object({
  period: IsoDate,
  periodEnd: IsoDate,
  retrievedAt: Timestamp,
  /** live: fetched from the source; snapshot: a recorded real response; generated: simulated. */
  retrievedFrom: z.enum(['live', 'snapshot', 'generated']),
  revision: z.number().int(),
});

export const MarketSeriesSchema = z.object({
  code: z.string(),
  kind: z.enum(['commodity', 'fx']),
  commodity: z.string(),
  description: z.string(),
  origin: z.enum(['market', 'simulated']),
  currency: z.string(),
  unit: z.string(),
  cadence: z.enum(['daily', 'monthly']),
  source: z.object({ name: z.string(), url: z.string(), licenceNote: z.string() }),
  latest: ObservationRefSchema.extend({ value: Decimal, freshness: FreshnessSchema }).nullable(),
  fetch: z.object({
    lastAttemptAt: Timestamp.nullable(),
    lastSuccessAt: Timestamp.nullable(),
    lastError: z.string().nullable(),
    consecutiveFailures: z.number().int(),
  }),
});
export type MarketSeries = z.infer<typeof MarketSeriesSchema>;

export const SeriesObservationSchema = ObservationRefSchema.extend({ value: Decimal });
export type SeriesObservation = z.infer<typeof SeriesObservationSchema>;

export const ObservationQuerySchema = z.object({ from: IsoDate.optional(), to: IsoDate.optional() }).strict();

export const ConversionSchema = z.object({
  /** The value in the series' own currency, per unit. */
  sourceValue: Decimal,
  sourceCurrency: z.string(),
  /** Naira per US dollar used. */
  rate: Decimal,
  /** period_average: the mean daily rate over the price's own period (a month for a monthly price). */
  rateMethod: z.enum(['period_average', 'latest_on_or_before']),
  rateFrom: IsoDate,
  rateTo: IsoDate,
  rateDays: z.number().int(),
  rateSeriesCode: z.string(),
  rateSourceName: z.string(),
  /**
   * True when no rate exists inside the price's period and the latest earlier one is older than the
   * FX series' staleness window; the price's freshness is then `stale` too.
   */
  rateStale: z.boolean(),
});

export const DerivationSchema = z.object({
  method: z.literal('benchmark_index'),
  /** The benchmark in naira per unit at the transaction's start, and now. */
  benchmarkStart: z.object({ period: IsoDate, perUnit: Kobo }),
  benchmarkLatest: z.object({ period: IsoDate, perUnit: Kobo }),
  changeBps: z.number().int(),
});

export const MarketPriceSchema = z.object({
  perUnit: Kobo,
  origin: z.enum(PRICE_ORIGINS),
  basisNote: z.string(),
  observation: ObservationRefSchema,
  freshness: FreshnessSchema,
  source: SeriesSourceSchema,
  conversion: ConversionSchema.nullable(),
  derivation: DerivationSchema.nullable(),
});
export type MarketPrice = z.infer<typeof MarketPriceSchema>;

export const PRICE_UNAVAILABLE_REASONS = [
  'no_series',
  'no_observations',
  'no_fx_rate',
  'unit_mismatch',
  'no_start_benchmark',
] as const;

export const SensitivityRowSchema = z.object({
  fallBps: z.number().int(),
  perUnit: Kobo,
  markToMarket: Kobo.nullable(),
  coverRatioBps: z.number().int().nullable(),
  /** Value lost against today's mark-to-market. */
  loss: Kobo.nullable(),
});

export const TransactionMarketSchema = z.object({
  transactionId: z.uuid(),
  reference: z.string(),
  commodity: z.string(),
  unit: z.string(),
  currency: z.literal('NGN'),
  price: MarketPriceSchema.nullable(),
  /** Why there is no price. Never shown as zero. */
  unavailable: z.object({ reason: z.enum(PRICE_UNAVAILABLE_REASONS), message: z.string() }).nullable(),
  procurementPrice: Kobo,
  projectedSalePrice: Kobo,
  /** Current price minus procurement price, per unit. */
  marginPerUnit: Kobo.nullable(),
  projectedMarginPerUnit: Kobo,
  priceVsProcurementBps: z.number().int().nullable(),
  priceVsProjectedBps: z.number().int().nullable(),
  /** From the latest published report (ADR-027); null until one is published. */
  verifiedVolume: Decimal.nullable(),
  /** Verified volume × current price. */
  markToMarket: Kobo.nullable(),
  outstandingPrincipal: Kobo,
  /** Mark-to-market ÷ outstanding principal, in basis points (10000 = fully covered). */
  coverRatioBps: z.number().int().nullable(),
  /** How far the price can fall before the stock no longer covers the outstanding principal. */
  headroomBps: z.number().int().nullable(),
  sensitivity: SensitivityRowSchema.array(),
  history: z.object({ period: IsoDate, perUnit: Kobo }).array(),
});
export type TransactionMarket = z.infer<typeof TransactionMarketSchema>;

export const CommodityExposureSchema = z.object({
  commodity: z.string(),
  unit: z.string(),
  transactions: z.number().int(),
  verifiedVolume: Decimal,
  markToMarket: Kobo,
  outstandingPrincipal: Kobo,
  coverRatioBps: z.number().int().nullable(),
  origins: z.enum(PRICE_ORIGINS).array(),
  anyStale: z.boolean(),
  sensitivity: z.object({ fallBps: z.number().int(), loss: Kobo }).array(),
});

export const MarketExposureSchema = z.object({
  currency: z.literal('NGN'),
  commodities: CommodityExposureSchema.array(),
  totals: z.object({
    markToMarket: Kobo,
    outstandingPrincipal: Kobo,
    coverRatioBps: z.number().int().nullable(),
    includesSimulated: z.boolean(),
    sensitivity: z.object({ fallBps: z.number().int(), loss: Kobo }).array(),
  }),
  /** Transactions not valued, and why: no price, or no published verification yet. */
  notValued: z.object({ transactionId: z.uuid(), reference: z.string(), reason: z.string() }).array(),
});
export type MarketExposure = z.infer<typeof MarketExposureSchema>;
