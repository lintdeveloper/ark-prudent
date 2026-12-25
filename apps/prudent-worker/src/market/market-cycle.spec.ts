import { describe, expect, it, vi } from 'vitest';
import { SERIES, seriesByCode } from '@ark-prudent/market-data';
import { type MarketDeps, type SeriesState, nextAttemptAfterMs, runMarketCycle } from './market-cycle';

const NOW = new Date('2026-12-25T10:00:00Z');
const soy = seriesByCode('imf-soybeans')!;
const sesame = seriesByCode('sim-sesame-ng')!;

function deps(states: Record<string, Partial<SeriesState>> = {}, over: Partial<MarketDeps> = {}) {
  const record = vi.fn().mockResolvedValue({ inserted: 1, revised: 0 });
  const recordFetch = vi.fn().mockResolvedValue(undefined);
  const fetch = vi.fn().mockResolvedValue([{ period: '2026-11-01', value: '445' }]);
  const d: MarketDeps = {
    series: [soy, sesame],
    state: async (code) => ({
      observations: 5,
      lastAttemptAt: null,
      lastSuccessAt: new Date(NOW.getTime() - 86_400_000),
      consecutiveFailures: 0,
      ...states[code],
    }),
    record,
    recordFetch,
    fetch,
    generate: () => [{ period: '2026-12-25', value: '1460000' }],
    snapshot: () => ({
      retrievedAt: '2026-12-25T07:31:00Z',
      observations: [{ period: '2026-10-01', value: '458' }],
    }),
    now: () => NOW,
    log: vi.fn(),
    ...over,
  };
  return { d, record, recordFetch, fetch };
}

describe('runMarketCycle', () => {
  it('generates the simulated series and never fetches it', async () => {
    const { d, record, fetch } = deps();
    await runMarketCycle(d, 'live');
    expect(record).toHaveBeenCalledWith('sim-sesame-ng', [{ period: '2026-12-25', value: '1460000' }], {
      retrievedAt: NOW,
      retrievedFrom: 'generated',
    });
    expect(fetch.mock.calls.map(([s]) => (s as { code: string }).code)).toEqual(['imf-soybeans']);
  });

  it('loads the recorded snapshot, with ITS retrieval time, only when the series is empty', async () => {
    const empty = deps({ 'imf-soybeans': { observations: 0 } });
    await runMarketCycle(empty.d, 'snapshot');
    expect(empty.record).toHaveBeenCalledWith('imf-soybeans', [{ period: '2026-10-01', value: '458' }], {
      retrievedAt: new Date('2026-12-25T07:31:00Z'),
      retrievedFrom: 'snapshot',
    });
    expect(empty.fetch).not.toHaveBeenCalled();

    // A series that already has data never reloads the snapshot (it would undo a later revision).
    const filled = deps();
    await runMarketCycle(filled.d, 'snapshot');
    expect(filled.record.mock.calls.map((call) => String(call[0]))).toEqual(['sim-sesame-ng']);
  });

  it('fetches a live series when due and records the success', async () => {
    const { d, record, recordFetch } = deps();
    await runMarketCycle(d, 'live');
    expect(record).toHaveBeenCalledWith('imf-soybeans', [{ period: '2026-11-01', value: '445' }], {
      retrievedAt: NOW,
      retrievedFrom: 'live',
    });
    expect(recordFetch).toHaveBeenCalledWith('imf-soybeans', { at: NOW });
  });

  it('records a failure and never substitutes anything for the missing value', async () => {
    const { d, record, recordFetch } = deps({}, { fetch: vi.fn().mockRejectedValue(new Error('HTTP 503')) });
    await runMarketCycle(d, 'live');
    expect(recordFetch).toHaveBeenCalledWith('imf-soybeans', { at: NOW, error: 'Error: HTTP 503' });
    expect(record.mock.calls.map((call) => String(call[0]))).toEqual(['sim-sesame-ng']);
  });

  it('waits for the cadence, and backs off after failures', async () => {
    const recent = deps({ 'imf-soybeans': { lastAttemptAt: new Date(NOW.getTime() - 3_600_000) } });
    await runMarketCycle(recent.d, 'live');
    expect(recent.fetch).not.toHaveBeenCalled();
    expect(nextAttemptAfterMs(soy, 0)).toBe(12 * 3_600_000);
    expect([1, 2, 3].map((f) => nextAttemptAfterMs(soy, f))).toEqual([300_000, 600_000, 1_200_000]);
    expect(nextAttemptAfterMs(soy, 20)).toBe(6 * 3_600_000);
  });

  it('keeps going when one series fails at the database, and does nothing when off', async () => {
    const { d, record } = deps({}, { state: vi.fn().mockRejectedValue(new Error('db down')) });
    await runMarketCycle(d, 'live');
    expect(record.mock.calls.map((call) => String(call[0]))).toEqual(['sim-sesame-ng']);
    const off = deps();
    await runMarketCycle(off.d, 'off');
    expect(off.record).not.toHaveBeenCalled();
  });

  it('asks for history when it has never succeeded or not for 20 days, so a missed month is refilled', async () => {
    const recent = deps();
    await runMarketCycle(recent.d, 'live');
    expect(recent.fetch.mock.calls[0]![2]).toBe(false);
    const never = deps({ 'imf-soybeans': { lastSuccessAt: null } });
    await runMarketCycle(never.d, 'live');
    expect(never.fetch.mock.calls[0]![2]).toBe(true);
    const long = deps({ 'imf-soybeans': { lastSuccessAt: new Date(NOW.getTime() - 21 * 86_400_000) } });
    await runMarketCycle(long.d, 'live');
    expect(long.fetch.mock.calls[0]![2]).toBe(true);
  });

  it('stops before the next series once shutdown begins', async () => {
    let stopping = false;
    const { d, record, fetch } = deps({}, { stopping: () => stopping });
    fetch.mockImplementation(async () => {
      stopping = true;
      return [{ period: '2026-11-01', value: '445' }];
    });
    await runMarketCycle(d, 'live');
    expect(record.mock.calls.map((call) => String(call[0]))).toEqual(['imf-soybeans']); // sesame never started
  });

  it('covers the whole catalogue', () => {
    expect(SERIES.map((s) => s.code)).toEqual([
      'imf-soybeans',
      'imf-lithium',
      'sim-sesame-ng',
      'cbn-usd-ngn',
      'oer-usd-ngn',
    ]);
  });
});
