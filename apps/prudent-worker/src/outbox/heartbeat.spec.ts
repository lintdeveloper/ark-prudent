import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { isHeartbeatFresh, writeHeartbeat } from './heartbeat';

describe('isHeartbeatFresh', () => {
  const now = new Date('2026-12-24T10:00:30Z');
  it('accepts a recent heartbeat and rejects a stale or garbled one', () => {
    expect(isHeartbeatFresh('2026-12-24T10:00:10Z', now, 30_000)).toBe(true);
    expect(isHeartbeatFresh('2026-12-24T09:59:00Z', now, 30_000)).toBe(false);
    expect(isHeartbeatFresh('not a date', now, 30_000)).toBe(false);
  });
});

describe('writeHeartbeat', () => {
  it('is never observed empty or partial by a reader polling while it rewrites', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'heartbeat-'));
    const file = join(dir, 'hb');
    try {
      await writeHeartbeat(file);
      let writing = true;
      const writer = (async () => {
        for (let i = 0; i < 400; i++) await writeHeartbeat(file);
        writing = false;
      })();
      const seen: string[] = [];
      while (writing) {
        seen.push(readFileSync(file, 'utf8'));
        await new Promise((r) => setImmediate(r));
      }
      await writer;
      expect(seen.length).toBeGreaterThan(0);
      expect(seen.filter((s) => Number.isNaN(Date.parse(s)))).toEqual([]);
      expect(readdirSync(dir)).toEqual(['hb']); // no temporary file left behind
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
    // 400 atomic rewrites: well under a second alone, but a full parallel build slowed it past the
    // 5 s default (S1/session-35). What it proves is about ordering, not speed.
  }, 30_000);
});
