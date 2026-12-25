import { type RawObservation, SourceFormatError } from '../observation';

export const OPEN_ER_URL = 'https://open.er-api.com/v6/latest/USD';

/** Parse open.er-api's latest USD rates: one observation, the NGN rate, dated by the provider's update time (UTC). */
export function parseOpenEr(body: unknown, today: string): RawObservation[] {
  const doc = body as {
    result?: string;
    base_code?: string;
    time_last_update_unix?: number;
    rates?: Record<string, unknown>;
  };
  if (doc.result !== 'success' || doc.base_code !== 'USD')
    throw new SourceFormatError('open.er-api response is not a USD success');
  const rate = doc.rates?.NGN;
  if (typeof rate !== 'number' || !Number.isFinite(rate) || rate <= 0)
    throw new SourceFormatError('open.er-api has no NGN rate');
  if (typeof doc.time_last_update_unix !== 'number')
    throw new SourceFormatError('open.er-api has no update time');
  const period = new Date(doc.time_last_update_unix * 1000).toISOString().slice(0, 10);
  if (period > today) throw new SourceFormatError(`open.er-api date is in the future: ${period}`);
  return [{ period, value: rate.toFixed(6) }];
}
