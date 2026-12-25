import { describe, expect, it, vi } from 'vitest';
import { SWEEP_MAX_BATCHES_PER_RUN, sweepRateLimitBuckets } from './rate-limit-sweeper';

describe('sweepRateLimitBuckets', () => {
  it('stops at the first short batch', async () => {
    const sweep = vi.fn().mockResolvedValueOnce(100).mockResolvedValueOnce(37);
    expect(await sweepRateLimitBuckets(sweep, 100)).toEqual({ removed: 137, batches: 2 });
    expect(sweep).toHaveBeenCalledWith(100);
  });

  it('is bounded per run even when every batch comes back full', async () => {
    const sweep = vi.fn().mockResolvedValue(100);
    expect(await sweepRateLimitBuckets(sweep, 100)).toEqual({
      removed: 100 * SWEEP_MAX_BATCHES_PER_RUN,
      batches: SWEEP_MAX_BATCHES_PER_RUN,
    });
  });

  it('runs once and removes nothing when nothing has expired', async () => {
    const sweep = vi.fn().mockResolvedValue(0);
    expect(await sweepRateLimitBuckets(sweep, 100)).toEqual({ removed: 0, batches: 1 });
  });
});
