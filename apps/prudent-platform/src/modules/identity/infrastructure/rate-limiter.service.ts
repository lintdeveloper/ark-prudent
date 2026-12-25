import { createHash } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import type { DatabaseClient } from '@ark-prudent/database';
import { DATABASE } from '../../../infrastructure/database.module';
import { ApiException } from '../../../infrastructure/api-exception';

export type RateLimit = { limit: number; windowSeconds: number };

/** The limits on public authentication endpoints (ADR-013 §9). Per-IP limits come from config. */
export const RATE_LIMITS = {
  /**
   * Attempts on one account, from any number of addresses. Each attempt is counted BEFORE the
   * password is verified (so a parallel burst cannot outrun the count) and a correct password clears
   * it, so in effect only failures accumulate and a person signing in often is never limited. Someone deliberately
   * failing against an account can make its owner wait until 15 minutes after they stop: a backoff
   * that ends, never a lock someone must lift (ADR-013 §9).
   */
  signInFailuresPerEmail: { limit: 10, windowSeconds: 15 * 60 },
  /**
   * Reset requests for one email FROM ONE CALLER (client IP, IPv6 per /64): a single caller cannot
   * bomb an inbox, and answers 429 past it. Keyed with the caller so that a stranger exhausting it
   * exhausts only their own allowance, never the owner's (S1/session-21, Workstream E).
   */
  resetPerEmailPerCaller: { limit: 3, windowSeconds: 60 * 60 },
  /**
   * Reset LINKS created for one account, from every caller together: the bound on how many emails
   * an account can receive. Over it, requests are dropped silently (AuthAccessPolicy). The window
   * equals the link lifetime, so whenever this withholds a link the owner already holds this many
   * that are still valid; a unit test keeps the two equal.
   */
  resetLinksPerAccount: { limit: 3, windowSeconds: 60 * 60 },
  publicPerIp: { limit: 30, windowSeconds: 60 },
  /**
   * Reset requests per IPv6 /48 (one site). The per-IP limit counts a /64, so a /48 alone holds
   * 65,536 of them: enough to keep the shared reset queue full and drop other people's requests.
   * IPv4 is already one address per bucket and is not counted here (S1/session-21 review).
   */
  resetPerSite: { limit: 120, windowSeconds: 60 },
} as const satisfies Record<string, RateLimit>;

/**
 * How long the worker keeps a bucket after its window started (prudent_sweep_rate_limit_buckets,
 * migration 20270108110000). Every window above must be shorter, or the sweep could delete a live
 * count; a unit test holds them to it.
 */
export const RATE_LIMIT_RETENTION_SECONDS = 24 * 60 * 60;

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

/** The IPv6 /48 a /64 bucket belongs to (one site), or null for an IPv4 address. */
export function rateLimitSite(address: string): string | null {
  if (!address.endsWith('::/64')) return null;
  return `${address.slice(0, -'::/64'.length).split(':').slice(0, 3).join(':')}::/48`;
}
