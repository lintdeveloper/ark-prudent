import { type RawObservation, SourceFormatError } from '../observation';

export const imfUrl = (indicator: string, startPeriod: string) =>
  `https://api.imf.org/external/sdmx/2.1/data/IMF.RES,PCPS/G001.${indicator}.USD.M?startPeriod=${startPeriod}`;

type Sdmx = {
  dataSets?: { series?: Record<string, { observations?: Record<string, unknown[]> }> }[];
  structure?: {
    dimensions?: {
      series?: { id: string; values: { id: string }[] }[];
      observation?: { id: string; values: { id: string }[] }[];
    };
  };
};

/**
 * Parse an IMF PCPS SDMX-JSON response for ONE indicator. Fails closed on anything unexpected: a
 * different indicator, more than one series, a non-monthly period, a non-numeric or negative value.
 */
export function parseImf(body: unknown, indicator: string, today: string): RawObservation[] {
  const doc = body as Sdmx;
  const seriesDims = doc.structure?.dimensions?.series ?? [];
  const ind = seriesDims.find((d) => d.id === 'INDICATOR');
  if (!ind || ind.values.length !== 1 || ind.values[0]!.id !== indicator)
    throw new SourceFormatError(`IMF response is not for ${indicator}`);
  const periods = doc.structure?.dimensions?.observation?.find((d) => d.id === 'TIME_PERIOD')?.values;
  const allSeries = Object.values(doc.dataSets?.[0]?.series ?? {});
  if (!periods || allSeries.length !== 1) throw new SourceFormatError('IMF response has no single series');
  const out: RawObservation[] = [];
  for (const [index, cells] of Object.entries(allSeries[0]!.observations ?? {})) {
    const id = periods[Number(index)]?.id;
    const match = id ? /^(\d{4})-M(\d{2})$/.exec(id) : null;
    if (!match) throw new SourceFormatError(`IMF period is not monthly: ${id}`);
    const value = cells[0];
    if (value === null || value === undefined) continue; // not yet published for that month
    if (typeof value !== 'string' || !/^\d+(\.\d+)?$/.test(value))
      throw new SourceFormatError(`IMF value is not a non-negative number: ${JSON.stringify(value)}`);
    const period = `${match[1]}-${match[2]}-01`;
    if (period > today) throw new SourceFormatError(`IMF period is in the future: ${period}`);
    out.push({ period, value });
  }
  if (out.length === 0) throw new SourceFormatError('IMF response has no observations');
  return out.sort((a, b) => a.period.localeCompare(b.period));
}
