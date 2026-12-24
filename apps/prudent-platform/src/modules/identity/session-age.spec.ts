import { describe, expect, it } from 'vitest';
import { exceedsAbsoluteLifetime } from './session-age';

describe('exceedsAbsoluteLifetime', () => {
  const start = new Date('2026-12-26T08:00:00Z');
  it('allows a session up to, but not at, its absolute limit', () => {
    expect(exceedsAbsoluteLifetime(start, new Date('2026-12-26T15:59:59Z'), 8)).toBe(false);
    expect(exceedsAbsoluteLifetime(start, new Date('2026-12-26T16:00:00Z'), 8)).toBe(true);
  });
});
