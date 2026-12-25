import { periodEnd } from './observation';

export type FreshnessStatus = 'current' | 'stale';

export interface Freshness {
  status: FreshnessStatus;
  /** The last day the value describes. */
  periodEnd: string;
  /** Whole days from the end of the period to `today`. */
  ageDays: number;
}

/**
 * Judged against the SERIES' own cadence, not one global TTL: a monthly index is current for weeks
 * after its month ends; a daily rate goes stale in days.
 */
export function freshness(
  period: string,
  cadence: 'daily' | 'monthly',
  staleAfterDays: number,
  today: string,
): Freshness {
  const end = periodEnd(period, cadence);
  const ageDays = Math.max(
    0,
    Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${end}T00:00:00Z`)) / 86_400_000),
  );
  return { status: ageDays > staleAfterDays ? 'stale' : 'current', periodEnd: end, ageDays };
}
