import { describe, expect, it, vi } from 'vitest';
import { generateSeries, fetchSeries } from './adapters';
import { SERIES, seriesByCode } from './catalogue';
import { divMicros, fromMicros, microsToKobo, mulMicros, toMicros } from './decimal';
import { SourceUnavailableError, fetchJson } from './fetch';
import { freshness } from './freshness';
import { SourceFormatError } from './observation';
import { SESAME_SIMULATION, simulate } from './simulate';
import { readSnapshot, snapshotObservations } from './snapshots';
import { parseCbn } from './sources/cbn';
import { parseImf } from './sources/imf';
import { parseOpenEr } from './sources/open-er';

const series = (code: string) => seriesByCode(code)!;
const TODAY = '2026-12-25';

describe('decimal', () => {
  it('is exact to six places, rounding half up, and converts naira to kobo', () => {
    expect(toMicros('445.171479476899')).toBe(445_171_479n);
    expect(toMicros('1.0000005')).toBe(1_000_001n);
    expect(fromMicros(toMicros('1396.96'))).toBe('1396.960000');
    // $445.171479 × ₦1,396.96 = ₦621,886.749304 (checked by hand: 621,647.20 + 239.549304)
    expect(fromMicros(mulMicros(toMicros('445.171479'), toMicros('1396.96')))).toBe('621886.749304');
    expect(fromMicros(divMicros(toMicros('3'), toMicros('2')))).toBe('1.500000');
    expect(microsToKobo(toMicros('621886.749304'))).toBe(62_188_675n);
    expect(() => toMicros('-1')).toThrow(RangeError);
    expect(() => toMicros('1e3')).toThrow(RangeError);
  });
});

describe('IMF parser (recorded response)', () => {
  it('reads the monthly soybean series in USD per tonne', () => {
    const obs = parseImf(readSnapshot('imf-soybeans')!.body, 'PSOYB', TODAY);
    expect(obs).toHaveLength(23);
    expect(obs[0]).toEqual({ period: '2025-01-01', value: '377.853040173913' });
    expect(obs.at(-1)).toEqual({ period: '2026-11-01', value: '445.171479476899' });
  });

  it('refuses a response for another indicator, a future period, or a malformed value', () => {
    const body = readSnapshot('imf-soybeans')!.body;
    expect(() => parseImf(body, 'PLITH', TODAY)).toThrow(SourceFormatError);
    expect(() => parseImf(body, 'PSOYB', '2026-10-15')).toThrow(/future/);
    const broken = structuredClone(body) as {
      dataSets: { series: Record<string, { observations: Record<string, unknown[]> }> }[];
    };
    Object.values(broken.dataSets[0]!.series)[0]!.observations['0'] = ['n/a'];
    expect(() => parseImf(broken, 'PSOYB', TODAY)).toThrow(/not a non-negative number/);
  });
});

describe('CBN parser (recorded response)', () => {
  it('reads the US dollar central rate per day and ignores other currencies', () => {
    const obs = parseCbn(readSnapshot('cbn-usd-ngn')!.body, TODAY);
    expect(obs.at(-1)).toEqual({ period: '2026-12-24', value: '1396.9600' });
    expect(obs[0]!.period).toBe('2026-08-03');
    expect(
      parseCbn(
        [
          { currency: 'CFA', ratedate: '2026-12-24', centralrate: '2.26' },
          ...[{ currency: 'US DOLLAR', ratedate: '2026-12-24', centralrate: '1396.96' }],
        ],
        TODAY,
      ),
    ).toHaveLength(1);
  });

  it('refuses a list with no US dollar, a malformed rate, or a future date', () => {
    expect(() => parseCbn([{ currency: 'CFA', ratedate: '2026-12-24', centralrate: '2' }], TODAY)).toThrow(
      /no US dollar/,
    );
    expect(() =>
      parseCbn([{ currency: 'US DOLLAR', ratedate: '2026-12-24', centralrate: '' }], TODAY),
    ).toThrow(/malformed/);
    expect(() =>
      parseCbn([{ currency: 'US DOLLAR', ratedate: '2026-12-26', centralrate: '1' }], TODAY),
    ).toThrow(/future/);
    expect(() => parseCbn({ rates: [] }, TODAY)).toThrow(/not a list/);
  });
});

describe('open.er-api parser (recorded response)', () => {
  it('reads the NGN rate dated by the provider update time', () => {
    expect(parseOpenEr(readSnapshot('oer-usd-ngn')!.body, TODAY)).toEqual([
      { period: '2026-12-25', value: '1395.704649' },
    ]);
    expect(() => parseOpenEr({ result: 'error' }, TODAY)).toThrow(SourceFormatError);
  });
});

describe('snapshots', () => {
  it('exist for every market series and parse with the live parser', () => {
    for (const s of SERIES.filter((x) => x.origin === 'market')) {
      const snap = snapshotObservations(s);
      expect(snap, s.code).not.toBeNull();
      expect(snap!.observations.length, s.code).toBeGreaterThan(0);
      expect(snap!.retrievedAt).toMatch(/^2026-12-25T/);
    }
  });
});

describe('simulation', () => {
  it('is deterministic: the same date always gives the same value, however far it is generated', () => {
    const short = simulate('sim-sesame-ng', SESAME_SIMULATION, '2026-07-01');
    const long = simulate('sim-sesame-ng', SESAME_SIMULATION, '2026-12-25');
    expect(long.slice(0, short.length)).toEqual(short);
    expect(long[0]).toEqual({ period: '2026-06-01', value: '1460000.000000' });
    expect(long).toHaveLength(208);
  });

  it('stays in a plausible band around its anchor', () => {
    const values = simulate('sim-sesame-ng', SESAME_SIMULATION, '2026-12-25').map((o) => Number(o.value));
    expect(Math.min(...values)).toBeGreaterThan(1_460_000 * 0.6);
    expect(Math.max(...values)).toBeLessThan(1_460_000 * 1.6);
  });

  it('can never be fetched, and a market series can never be generated', async () => {
    await expect(fetchSeries(series('sim-sesame-ng'), TODAY)).rejects.toThrow(/not a market series/);
    expect(() => generateSeries(series('imf-soybeans'), TODAY)).toThrow(/not a simulated series/);
    expect(generateSeries(series('sim-sesame-ng'), TODAY).at(-1)!.period).toBe(TODAY);
  });
});

describe('catalogue', () => {
  it('states an origin, a source and a description for every series, with unique codes', () => {
    expect(new Set(SERIES.map((s) => s.code)).size).toBe(SERIES.length);
    for (const s of SERIES) {
      expect(['market', 'simulated']).toContain(s.origin);
      expect(s.description.length).toBeGreaterThan(20);
      expect(s.sourceUrl).toMatch(/^https:\/\//);
    }
    expect(
      SERIES.filter((s) => s.origin === 'simulated').every((s) => s.description.startsWith('SIMULATED')),
    ).toBe(true);
  });
});

describe('freshness', () => {
  it('judges each series against its own cadence', () => {
    // November's monthly average stays current until mid-January.
    expect(freshness('2026-11-01', 'monthly', 45, TODAY)).toEqual({
      status: 'current',
      periodEnd: '2026-11-30',
      ageDays: 25,
    });
    expect(freshness('2026-10-01', 'monthly', 45, TODAY)).toMatchObject({ status: 'stale', ageDays: 55 });
    expect(freshness('2026-12-24', 'daily', 4, TODAY)).toMatchObject({ status: 'current', ageDays: 1 });
    expect(freshness('2026-12-20', 'daily', 4, TODAY)).toMatchObject({ status: 'stale', ageDays: 5 });
  });
});

describe('fetchJson', () => {
  const reply = (status: number, body: unknown = {}) => ({
    ok: status < 300,
    status,
    json: async () => body,
  });
  const opts = { sleep: async () => undefined, random: () => 0 };

  it('retries a 5xx and a network error, then succeeds', async () => {
    const fetch = vi
      .fn()
      .mockRejectedValueOnce(new Error('reset'))
      .mockResolvedValueOnce(reply(503))
      .mockResolvedValueOnce(reply(200, { ok: 1 }));
    await expect(fetchJson('u', { ...opts, fetch })).resolves.toEqual({ ok: 1 });
    expect(fetch).toHaveBeenCalledTimes(3);
  });

  it('gives up after the last attempt, and does not retry a 404', async () => {
    const down = vi.fn().mockResolvedValue(reply(502));
    await expect(fetchJson('u', { ...opts, fetch: down })).rejects.toThrow(SourceUnavailableError);
    expect(down).toHaveBeenCalledTimes(3);
    const missing = vi.fn().mockResolvedValue(reply(404));
    await expect(fetchJson('u', { ...opts, fetch: missing })).rejects.toThrow(/HTTP 404/);
    expect(missing).toHaveBeenCalledTimes(1);
  });
});
