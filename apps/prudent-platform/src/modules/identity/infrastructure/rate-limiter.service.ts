import { createHash } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import type { DatabaseClient } from '@ark-prudent/database';
import { DATABASE } from '../../../infrastructure/database.module';
import { ApiException } from '../../../infrastructure/api-exception';

export type RateLimit = { limit: number; windowSeconds: number };

/** The limits on public authentication endpoints (ADR-013 §9). Per-IP limits come from config. */
export const RATE_LIMITS = {
  /**
   * Wrong passwords for one account, from any number of addresses. Only FAILURES count and a correct
   * password clears the count, so a person signing in often is never limited. Someone deliberately
   * failing against an account can make its owner wait until 15 minutes after they stop: a backoff
   * that ends, never a lock someone must lift (ADR-013 §9).
   */
  signInFailuresPerEmail: { limit: 10, windowSeconds: 15 * 60 },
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

  /** Refuse with 429 if `key` has used its window up, WITHOUT counting this attempt. */
  async check(key: string, { limit, windowSeconds }: RateLimit): Promise<void> {
    const [row] = await this.db.$queryRaw<{ hits: number; retry_after: number }[]>`
      SELECT hits,
        GREATEST(1, CEIL(EXTRACT(EPOCH FROM (window_start + make_interval(secs => ${windowSeconds}) - now()))))::int AS retry_after
        FROM rate_limit_buckets
       WHERE key = ${key} AND window_start > now() - make_interval(secs => ${windowSeconds})`;
    if (row && row.hits >= limit) throw tooMany(row.retry_after);
  }

  /** Forget `key`'s count (a correct password clears the failures before it). */
  async clear(key: string): Promise<void> {
    await this.db.$executeRaw`DELETE FROM rate_limit_buckets WHERE key = ${key}`;
  }

  /** Count one attempt against `key`; over the limit is a 429 carrying `retryAfterSeconds`. */
  async hit(key: string, rule: RateLimit): Promise<void> {
    const row = await this.record(key, rule.windowSeconds);
    if (row.hits > rule.limit) throw tooMany(row.retry_after);
  }

  /** Count one attempt against `key` and refuse nothing (the caller is already answering). */
  async record(key: string, windowSeconds: number): Promise<{ hits: number; retry_after: number }> {
    const [row] = await this.db.$queryRaw<{ hits: number; retry_after: number }[]>`
      INSERT INTO rate_limit_buckets AS b (key, window_start, hits) VALUES (${key}, now(), 1)
      ON CONFLICT (key) DO UPDATE SET
        hits = CASE WHEN b.window_start <= now() - make_interval(secs => ${windowSeconds}) THEN 1 ELSE b.hits + 1 END,
        window_start = CASE WHEN b.window_start <= now() - make_interval(secs => ${windowSeconds}) THEN now() ELSE b.window_start END
      RETURNING hits,
        GREATEST(1, CEIL(EXTRACT(EPOCH FROM (window_start + make_interval(secs => ${windowSeconds}) - now()))))::int AS retry_after`;
    if (!row) throw new Error('rate limit upsert returned no row');
    return row;
  }
}

function tooMany(retryAfterSeconds: number): ApiException {
  return new ApiException('too_many_requests', {
    message: `Too many attempts. Try again in ${retryAfterSeconds} seconds.`,
    meta: { retryAfterSeconds },
  });
}
