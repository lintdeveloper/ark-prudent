import { describe, expect, it } from 'vitest';
import { isHeartbeatFresh } from './heartbeat';

describe('isHeartbeatFresh', () => {
  const now = new Date('2026-12-24T10:00:30Z');
  it('accepts a recent heartbeat and rejects a stale or garbled one', () => {
    expect(isHeartbeatFresh('2026-12-24T10:00:10Z', now, 30_000)).toBe(true);
    expect(isHeartbeatFresh('2026-12-24T09:59:00Z', now, 30_000)).toBe(false);
    expect(isHeartbeatFresh('not a date', now, 30_000)).toBe(false);
  });
});
