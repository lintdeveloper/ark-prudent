import { rename, writeFile } from 'node:fs/promises';

/**
 * Liveness without an HTTP server: the relay touches a file after every poll cycle, and the
 * container healthcheck (dist/healthcheck.js) fails when the file goes stale. A worker whose loop
 * has wedged is therefore restarted even though its process is still running.
 *
 * Written to a temporary file and renamed into place, which is atomic on POSIX: a reader sees the
 * previous timestamp or the new one, never an empty or half-written file. A plain writeFile
 * truncates first, so the healthcheck (or a test) reading in between saw "" and a healthy worker
 * read as stale (CI, S1/session-21: `Date.parse('')` is NaN).
 */
export async function writeHeartbeat(path: string, now = new Date()): Promise<void> {
  const temporary = `${path}.${process.pid}.tmp`;
  await writeFile(temporary, now.toISOString(), 'utf8');
  await rename(temporary, path);
}

export function isHeartbeatFresh(contents: string, now: Date, maxAgeMs: number): boolean {
  const at = Date.parse(contents.trim());
  return Number.isFinite(at) && now.getTime() - at <= maxAgeMs;
}
