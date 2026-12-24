import { describe, expect, it } from 'vitest';
import { retryDelayMs } from './outbox';

describe('retryDelayMs', () => {
  it('grows exponentially and is capped', () => {
    const max = () => 0.999999;
    expect(retryDelayMs(1, 1000, 60_000, max)).toBe(999);
    expect(retryDelayMs(4, 1000, 60_000, max)).toBe(7999);
    expect(retryDelayMs(30, 1000, 60_000, max)).toBe(59_999);
  });

  it('uses full jitter so retries from many workers do not synchronise', () => {
    expect(retryDelayMs(5, 1000, 60_000, () => 0)).toBe(0);
  });
});
