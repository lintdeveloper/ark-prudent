import { Inject, Injectable, type OnApplicationBootstrap, type OnApplicationShutdown } from '@nestjs/common';
import type { DatabaseClient } from '@ark-prudent/database';
import { withSpan } from '@ark-prudent/telemetry';
import { PinoLogger } from 'nestjs-pino';
import { WORKER_CONFIG, type WorkerConfig } from '../config';
import { DATABASE } from '../database';

/** At most this many batches per run, so one run is bounded even after a long outage. */
export const SWEEP_MAX_BATCHES_PER_RUN = 10;

/** One sweep run: batches until one comes back short, or the per-run cap. Returns rows removed. */
export async function sweepRateLimitBuckets(
  sweep: (limit: number) => Promise<number>,
  batch: number,
  maxBatches = SWEEP_MAX_BATCHES_PER_RUN,
): Promise<{ removed: number; batches: number }> {
  let removed = 0;
  let batches = 0;
  while (batches < maxBatches) {
    const n = await sweep(batch);
    batches += 1;
    removed += n;
    if (n < batch) break;
  }
  return { removed, batches };
}

/**
 * Removes rate-limit buckets whose window started more than 24 hours ago (S1/session-21,
 * Workstream F). The deleting is done by prudent_sweep_rate_limit_buckets(), which this role may
 * execute and which is the worker's only access to the table: bounded per call, index-driven, and
 * skipping rows a sign-in holds, so several workers can run it at once without waiting on each
 * other or on a request. Each run logs what it removed. A failed run is logged and retried at the
 * next interval; buckets only age, so nothing is lost by waiting.
 */
@Injectable()
export class RateLimitSweeper implements OnApplicationBootstrap, OnApplicationShutdown {
  private timer?: NodeJS.Timeout;
  private running?: Promise<void>;

  constructor(
    @Inject(WORKER_CONFIG) private readonly config: WorkerConfig,
    @Inject(DATABASE) private readonly db: DatabaseClient,
    private readonly log: PinoLogger,
  ) {
    this.log.setContext('RateLimitSweeper');
  }

  onApplicationBootstrap(): void {
    if (this.config.RATE_LIMIT_SWEEP_INTERVAL_MS === 0) return;
    this.tick();
    this.timer = setInterval(() => this.tick(), this.config.RATE_LIMIT_SWEEP_INTERVAL_MS);
  }

  async onApplicationShutdown(): Promise<void> {
    if (this.timer) clearInterval(this.timer);
    await this.running;
  }

  /** Never overlaps itself. */
  private tick(): void {
    if (this.running) return;
    this.running = withSpan(
      'rate_limit.sweep',
      {},
      async (span) => {
        const swept = await sweepRateLimitBuckets(async (limit) => {
          const [row] = await this.db.$queryRaw<{ removed: number }[]>`
            SELECT prudent_sweep_rate_limit_buckets(${limit}::int) AS removed`;
          return row?.removed ?? 0;
        }, this.config.RATE_LIMIT_SWEEP_BATCH);
        span.setAttributes({ 'ark.removed': swept.removed, 'ark.batches': swept.batches });
        return swept;
      },
      { root: true },
    )
      .then(({ removed, batches }) => this.log.info({ removed, batches }, 'expired rate-limit buckets swept'))
      .catch((error: unknown) =>
        this.log.error(
          { err: error instanceof Error ? error.message : String(error) },
          'rate-limit sweep failed',
        ),
      )
      .finally(() => {
        this.running = undefined;
      });
  }
}
