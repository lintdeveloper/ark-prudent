import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { SeriesDefinition } from './catalogue';
import { sourceRequest } from './adapters';
import type { RawObservation } from './observation';

/**
 * Real responses recorded from each source (see `snapshots/`), so a deployment shows real,
 * correctly dated prices even when a source is down, and tests never touch the network. A value
 * loaded from a snapshot keeps the snapshot's retrieval time; it is never re-dated as fresh.
 */
export interface Snapshot {
  source: string;
  url: string;
  retrievedAt: string;
  body: unknown;
}

const DIR = join(__dirname, '..', 'snapshots');

export function readSnapshot(code: string): Snapshot | null {
  try {
    return JSON.parse(readFileSync(join(DIR, `${code}.json`), 'utf8')) as Snapshot;
  } catch {
    return null;
  }
}

/** The snapshot's observations, parsed by the same parser as a live response. */
export function snapshotObservations(
  series: SeriesDefinition,
): { retrievedAt: string; observations: RawObservation[] } | null {
  const snap = readSnapshot(series.code);
  if (!snap || series.origin !== 'market') return null;
  const { parse } = sourceRequest(series, { history: true });
  return { retrievedAt: snap.retrievedAt, observations: parse(snap.body, snap.retrievedAt.slice(0, 10)) };
}
