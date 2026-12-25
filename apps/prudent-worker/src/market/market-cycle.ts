import type { RawObservation, SeriesDefinition } from '@ark-prudent/market-data';

export type MarketDataMode = 'live' | 'snapshot' | 'off';

export interface SeriesState {
  observations: number;
  lastAttemptAt: Date | null;
  lastSuccessAt: Date | null;
  consecutiveFailures: number;
}

export interface MarketDeps {
  series: readonly SeriesDefinition[];
  state(code: string): Promise<SeriesState>;
  record(
    code: string,
    values: readonly RawObservation[],
    meta: { retrievedAt: Date; retrievedFrom: 'live' | 'snapshot' | 'generated' },
  ): Promise<{ inserted: number; revised: number }>;
  recordFetch(code: string, outcome: { at: Date; error?: string }): Promise<void>;
  /** `history`: ask the source for its full history (CBN), not just the current window. */
  fetch(series: SeriesDefinition, today: string, history: boolean): Promise<RawObservation[]>;
  generate(series: SeriesDefinition, today: string): RawObservation[];
  snapshot(series: SeriesDefinition): { retrievedAt: string; observations: RawObservation[] } | null;
  now(): Date;
  log(level: 'info' | 'warn', message: string, fields: Record<string, unknown>): void;
  /** Checked before each series, so shutdown never waits for the rest of a cycle. */
  stopping?(): boolean;
}

/** Without a success for this long, the next fetch asks for history so a missed month is refilled. */
export const HISTORY_AFTER_MS = 20 * 86_400_000;

/** How long to wait after an attempt before the next one: by cadence, or by backoff after failures. */
export function nextAttemptAfterMs(series: SeriesDefinition, failures: number): number {
  if (failures > 0) return Math.min(5 * 60_000 * 2 ** (failures - 1), 6 * 3_600_000);
  return series.cadence === 'monthly' ? 12 * 3_600_000 : 3 * 3_600_000;
}

/**
 * One pass over the catalogue (ADR-028):
 * - a SIMULATED series is generated through today, labelled `generated`; it is never fetched;
 * - a MARKET series with no data yet loads its recorded snapshot first, keeping the snapshot's own
 *   retrieval time, so a demo shows real, honestly dated prices even when the source is down;
 * - in `live` mode a market series is then fetched when due, and a failure is recorded with backoff.
 *   A failed fetch never falls back to simulated data: the last real value stays, and ages.
 */
export async function runMarketCycle(deps: MarketDeps, mode: MarketDataMode): Promise<void> {
  if (mode === 'off') return;
  const now = deps.now();
  const today = now.toISOString().slice(0, 10);
  for (const series of deps.series) {
    if (deps.stopping?.()) return;
    try {
      if (series.origin === 'simulated') {
        const result = await deps.record(series.code, deps.generate(series, today), {
          retrievedAt: now,
          retrievedFrom: 'generated',
        });
        if (result.inserted || result.revised)
          deps.log('info', 'simulated prices generated', { series: series.code, ...result });
        continue;
      }
      const state = await deps.state(series.code);
      if (state.observations === 0) {
        const snap = deps.snapshot(series);
        if (snap) {
          const result = await deps.record(series.code, snap.observations, {
            retrievedAt: new Date(snap.retrievedAt),
            retrievedFrom: 'snapshot',
          });
          deps.log('info', 'loaded recorded snapshot', {
            series: series.code,
            retrievedAt: snap.retrievedAt,
            ...result,
          });
        }
      }
      if (mode !== 'live') continue;
      if (
        state.lastAttemptAt &&
        now.getTime() - state.lastAttemptAt.getTime() < nextAttemptAfterMs(series, state.consecutiveFailures)
      )
        continue;
      try {
        const history =
          state.lastSuccessAt === null || now.getTime() - state.lastSuccessAt.getTime() > HISTORY_AFTER_MS;
        const values = await deps.fetch(series, today, history);
        const result = await deps.record(series.code, values, { retrievedAt: now, retrievedFrom: 'live' });
        await deps.recordFetch(series.code, { at: now });
        deps.log('info', 'prices fetched', { series: series.code, ...result });
      } catch (error) {
        const message = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
        await deps.recordFetch(series.code, { at: now, error: message });
        deps.log('warn', 'price fetch failed; the last value stays and ages', {
          series: series.code,
          error: message,
          failures: state.consecutiveFailures + 1,
        });
      }
    } catch (error) {
      // One series' problem (a database error) must not stop the others.
      deps.log('warn', 'market data cycle failed for a series', {
        series: series.code,
        error: String(error),
      });
    }
  }
}
