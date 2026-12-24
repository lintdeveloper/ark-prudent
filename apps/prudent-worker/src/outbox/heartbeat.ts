import { writeFile } from 'node:fs/promises';

/**
 * Liveness without an HTTP server: the relay touches a file after every poll cycle, and the
 * container healthcheck (dist/healthcheck.js) fails when the file goes stale. A worker whose loop
 * has wedged is therefore restarted even though its process is still running.
 */
export async function writeHeartbeat(path: string, now = new Date()): Promise<void> {
  await writeFile(path, now.toISOString(), 'utf8');
}

export function isHeartbeatFresh(contents: string, now: Date, maxAgeMs: number): boolean {
  const at = Date.parse(contents.trim());
  return Number.isFinite(at) && now.getTime() - at <= maxAgeMs;
}
