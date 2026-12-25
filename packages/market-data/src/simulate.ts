import { createHash } from 'node:crypto';
import type { RawObservation } from './observation';

export interface SimulationConfig {
  /** The first simulated day. */
  start: string;
  /** The naira price per unit the walk starts at and is pulled back towards. */
  anchor: number;
  /** Daily volatility of log returns. */
  sigma: number;
  /** Daily pull back towards the anchor (mean reversion), so the walk cannot drift to absurd levels. */
  reversion: number;
}

export const SESAME_SIMULATION: SimulationConfig = {
  start: '2026-06-01',
  anchor: 1_460_000,
  sigma: 0.012,
  reversion: 0.03,
};

/**
 * A deterministic, seeded, mean-reverting random walk: the value for a date depends only on the
 * series code and the configuration, never on when or how often it is generated, so a replay or a
 * backfill reproduces the same numbers. Values are whole naira.
 */
export function simulate(code: string, config: SimulationConfig, through: string): RawObservation[] {
  const out: RawObservation[] = [];
  let logPrice = Math.log(config.anchor);
  const anchor = Math.log(config.anchor);
  for (let day = new Date(`${config.start}T00:00:00Z`); ; day = new Date(day.getTime() + 86_400_000)) {
    const period = day.toISOString().slice(0, 10);
    if (period > through) break;
    if (period !== config.start)
      logPrice += config.reversion * (anchor - logPrice) + config.sigma * normal(`${code}|${period}`);
    out.push({ period, value: `${Math.round(Math.exp(logPrice))}.000000` });
  }
  return out;
}

/** A standard normal draw derived from a seed (Box–Muller over two hash-derived uniforms). */
function normal(seed: string): number {
  const h = createHash('sha256').update(seed).digest();
  const u1 = (h.readUInt32BE(0) + 1) / 4_294_967_297;
  const u2 = h.readUInt32BE(4) / 4_294_967_296;
  return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
}
