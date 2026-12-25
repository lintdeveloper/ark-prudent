/** One value for one period, as a source reported it. `period` is the period's first day. */
export interface RawObservation {
  /** YYYY-MM-DD: the day, or the first day of the month for a monthly series. */
  period: string;
  /** A non-negative decimal string, exactly as reported (normalised to six places when stored). */
  value: string;
}

export class SourceFormatError extends Error {
  override readonly name = 'SourceFormatError';
}

/** The last day of an observation's period. */
export function periodEnd(period: string, cadence: 'daily' | 'monthly'): string {
  if (cadence === 'daily') return period;
  const [y, m] = period.split('-').map(Number);
  return new Date(Date.UTC(y!, m, 0)).toISOString().slice(0, 10);
}
