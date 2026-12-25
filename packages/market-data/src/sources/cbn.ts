import { type RawObservation, SourceFormatError } from '../observation';

/** The current month only (≈30 KB); the full history endpoint is ≈8 MB. */
export const CBN_CURRENT_URL = 'https://www.cbn.gov.ng/api/GetAllExchangeRatesGRAPH';
export const CBN_HISTORY_URL = 'https://www.cbn.gov.ng/api/GetAllExchangeRates';

/**
 * Parse the Central Bank of Nigeria exchange-rate list: the US DOLLAR central rate per day. Rows for
 * other currencies are ignored; a US dollar row with a malformed date or rate fails the whole parse.
 */
export function parseCbn(body: unknown, today: string): RawObservation[] {
  if (!Array.isArray(body)) throw new SourceFormatError('CBN response is not a list');
  const out = new Map<string, string>();
  for (const row of body as Record<string, unknown>[]) {
    const text = (v: unknown): string => (typeof v === 'string' || typeof v === 'number' ? String(v) : '');
    if (text(row.currency).trim().toUpperCase() !== 'US DOLLAR') continue;
    const date = text(row.ratedate).slice(0, 10);
    const rate = text(row.centralrate).trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new SourceFormatError(`CBN date is malformed: ${date}`);
    if (!/^\d+(\.\d+)?$/.test(rate) || Number(rate) <= 0)
      throw new SourceFormatError(`CBN rate is malformed: ${rate}`);
    if (date > today) throw new SourceFormatError(`CBN date is in the future: ${date}`);
    out.set(date, rate);
  }
  if (out.size === 0) throw new SourceFormatError('CBN response has no US dollar rate');
  return [...out]
    .map(([period, value]) => ({ period, value }))
    .sort((a, b) => a.period.localeCompare(b.period));
}
