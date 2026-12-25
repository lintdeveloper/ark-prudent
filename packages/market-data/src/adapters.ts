import type { SeriesDefinition } from './catalogue';
import { type FetchOptions, fetchJson } from './fetch';
import type { RawObservation } from './observation';
import { SESAME_SIMULATION, simulate } from './simulate';
import { CBN_CURRENT_URL, CBN_HISTORY_URL, parseCbn } from './sources/cbn';
import { imfUrl, parseImf } from './sources/imf';
import { OPEN_ER_URL, parseOpenEr } from './sources/open-er';

const IMF_INDICATOR: Record<string, string> = { 'imf-soybeans': 'PSOYB', 'imf-lithium': 'PLITH' };
const SIMULATIONS: Record<string, typeof SESAME_SIMULATION> = { 'sim-sesame-ng': SESAME_SIMULATION };

/** Where a live fetch for the series goes: the URL and the parser for its body. */
export function sourceRequest(
  series: SeriesDefinition,
  opts: { history?: boolean } = {},
): { url: string; parse: (body: unknown, today: string) => RawObservation[] } {
  switch (series.source) {
    case 'imf': {
      const indicator = IMF_INDICATOR[series.code];
      if (!indicator) throw new Error(`no IMF indicator for ${series.code}`);
      return { url: imfUrl(indicator, '2025-01'), parse: (b, t) => parseImf(b, indicator, t) };
    }
    case 'cbn':
      return { url: opts.history ? CBN_HISTORY_URL : CBN_CURRENT_URL, parse: parseCbn };
    case 'open-er-api':
      return { url: OPEN_ER_URL, parse: parseOpenEr };
    case 'simulation':
      throw new Error(`${series.code} is simulated; it is generated, never fetched`);
  }
}

/** Fetch and parse a MARKET series. A simulated series can never be fetched, and is never a fallback. */
export async function fetchSeries(
  series: SeriesDefinition,
  today: string,
  options: FetchOptions & { history?: boolean } = {},
): Promise<RawObservation[]> {
  if (series.origin !== 'market') throw new Error(`${series.code} is not a market series`);
  const { url, parse } = sourceRequest(series, options);
  return parse(await fetchJson(url, options), today);
}

/** Generate a SIMULATED series through `today`. Refuses a market series. */
export function generateSeries(series: SeriesDefinition, today: string): RawObservation[] {
  const config = SIMULATIONS[series.code];
  if (series.origin !== 'simulated' || !config) throw new Error(`${series.code} is not a simulated series`);
  return simulate(series.code, config, today);
}
