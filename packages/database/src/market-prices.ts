import type { DatabaseClient } from './client';
import type { Tx } from './tenant-scope';

/** A value for a period, as a source reported it (see @ark-prudent/market-data). */
export interface PriceValue {
  /** YYYY-MM-DD, the first day of the period. */
  period: string;
  /** Decimal string, non-negative. */
  value: string;
}

export type RetrievedFrom = 'live' | 'snapshot' | 'generated';

/**
 * Record observations for one series, append-only (ADR-028). A period seen for the first time is
 * revision 1; a period whose value CHANGED gets the next revision (the IMF and the World Bank revise
 * recent months); an unchanged value writes nothing. Values are compared as numbers by Postgres,
 * so "1396.96" and "1396.960000" are the same value.
 */
export async function recordPriceObservations(
  db: DatabaseClient,
  seriesCode: string,
  values: readonly PriceValue[],
  meta: { retrievedAt: Date; retrievedFrom: RetrievedFrom },
): Promise<{ inserted: number; revised: number }> {
  if (values.length === 0) return { inserted: 0, revised: 0 };
  return db.$transaction((tx) => recordPriceObservationsTx(tx, seriesCode, values, meta));
}

/** As `recordPriceObservations`, inside a transaction the caller owns. */
export async function recordPriceObservationsTx(
  tx: Tx,
  seriesCode: string,
  values: readonly PriceValue[],
  meta: { retrievedAt: Date; retrievedFrom: RetrievedFrom },
): Promise<{ inserted: number; revised: number }> {
  // One writer per series at a time, so two runs cannot both write revision N + 1.
  await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${`price_series:${seriesCode}`}))::text AS locked`;
  const rows = await tx.$queryRaw<{ kind: 'new' | 'revised' }[]>`
      WITH incoming AS (
        SELECT (v->>'period')::date AS period, (v->>'value')::numeric(20, 6) AS value
          FROM jsonb_array_elements(${JSON.stringify(values)}::jsonb) v
      ),
      latest AS (
        SELECT DISTINCT ON (o.period) o.period, o.value, o.revision
          FROM price_observations o
         WHERE o.series_code = ${seriesCode} AND o.period IN (SELECT period FROM incoming)
         ORDER BY o.period, o.revision DESC
      ),
      changed AS (
        SELECT i.period, i.value, COALESCE(l.revision, 0) + 1 AS revision,
               CASE WHEN l.revision IS NULL THEN 'new' ELSE 'revised' END AS kind
          FROM incoming i LEFT JOIN latest l ON l.period = i.period
         WHERE l.value IS DISTINCT FROM i.value
      ),
      written AS (
        INSERT INTO price_observations (id, series_code, period, value, revision, retrieved_at, retrieved_from)
        SELECT gen_random_uuid(), ${seriesCode}, c.period, c.value, c.revision, ${meta.retrievedAt}, ${meta.retrievedFrom}
          FROM changed c
        RETURNING period
      )
      SELECT c.kind FROM changed c JOIN written w ON w.period = c.period`;
  return {
    inserted: rows.filter((r) => r.kind === 'new').length,
    revised: rows.filter((r) => r.kind === 'revised').length,
  };
}

/** Record the outcome of a fetch attempt on the series (worker only: a column-level grant). */
export async function recordPriceFetch(
  db: DatabaseClient,
  seriesCode: string,
  outcome: { at: Date; error?: string },
): Promise<void> {
  if (outcome.error === undefined)
    await db.$executeRaw`
      UPDATE price_series SET last_attempt_at = ${outcome.at}, last_success_at = ${outcome.at}, last_error = NULL,
             consecutive_failures = 0
       WHERE code = ${seriesCode}`;
  else
    await db.$executeRaw`
      UPDATE price_series SET last_attempt_at = ${outcome.at}, last_error = ${outcome.error.slice(0, 500)},
             consecutive_failures = consecutive_failures + 1
       WHERE code = ${seriesCode}`;
}

export interface PriceSeriesStatus {
  code: string;
  origin: 'market' | 'simulated';
  observations: number;
  lastAttemptAt: Date | null;
  lastSuccessAt: Date | null;
  consecutiveFailures: number;
}

export async function readPriceSeriesStatus(db: DatabaseClient): Promise<PriceSeriesStatus[]> {
  return db.$queryRaw<PriceSeriesStatus[]>`
    SELECT s.code, s.origin, (SELECT count(*)::int FROM price_observations o WHERE o.series_code = s.code) AS observations,
           s.last_attempt_at AS "lastAttemptAt", s.last_success_at AS "lastSuccessAt",
           s.consecutive_failures AS "consecutiveFailures"
      FROM price_series s ORDER BY s.code`;
}
