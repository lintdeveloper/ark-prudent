import { createHash } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import type { DatabaseClient } from '@ark-prudent/database';
import { DATABASE } from '../../infrastructure/database.module';
import { ApiException } from '../../infrastructure/api-exception';

export type RateLimit = { limit: number; windowSeconds: number };

/** The limits on public authentication endpoints (ADR-013 §9). Per-IP limits come from config. */
export const RATE_LIMITS = {
  /** Guessing one account's password, from any number of addresses: backoff, never lockout. */
  signInPerEmail: { limit: 10, windowSeconds: 15 * 60 },
  resetPerEmail: { limit: 3, windowSeconds: 60 * 60 },
  publicPerIp: { limit: 30, windowSeconds: 60 },
} as const satisfies Record<string, RateLimit>;

/** Rate-limit keys never contain a raw email address. */
export const emailKey = (email: string) => createHash('sha256').update(email.toLowerCase()).digest('hex');

/**
 * Fixed-window counters in Postgres, so a limit holds across API instances and restarts. One
 * statement increments, or restarts an expired window, atomically: two concurrent requests can never
 * both see the last free slot.
 */
@Injectable()
export class RateLimiterService {
  constructor(@Inject(DATABASE) private readonly db: DatabaseClient) {}

  /** Count one attempt against `key`; over the limit is a 429 carrying `retryAfterSeconds`. */
  async hit(key: string, { limit, windowSeconds }: RateLimit): Promise<void> {
    const [row] = await this.db.$queryRaw<{ hits: number; retry_after: number }[]>`
      INSERT INTO rate_limit_buckets AS b (key, window_start, hits) VALUES (${key}, now(), 1)
      ON CONFLICT (key) DO UPDATE SET
        hits = CASE WHEN b.window_start <= now() - make_interval(secs => ${windowSeconds}) THEN 1 ELSE b.hits + 1 END,
        window_start = CASE WHEN b.window_start <= now() - make_interval(secs => ${windowSeconds}) THEN now() ELSE b.window_start END
      RETURNING hits,
        GREATEST(1, CEIL(EXTRACT(EPOCH FROM (window_start + make_interval(secs => ${windowSeconds}) - now()))))::int AS retry_after`;
    if (row && row.hits > limit) {
      throw new ApiException('too_many_requests', {
        message: `Too many attempts. Try again in ${row.retry_after} seconds.`,
        meta: { retryAfterSeconds: row.retry_after },
      });
    }
  }
}
