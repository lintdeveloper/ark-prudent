import { Inject, Injectable, Logger } from '@nestjs/common';
import type { Pool } from 'pg';
import { RATE_LIMITS, RateLimiterService } from './rate-limiter.service';

/** Better Auth's own pool, connected as prudent_auth (ADR-036). */
export const AUTH_POOL = Symbol('AUTH_POOL');

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * What Better Auth may hand out, decided in its database hooks so that EVERY path that creates a
 * session (sign-in, the sign-in after accepting an invitation) or a reset token goes through it
 * (S1/session-21, Workstreams C and E):
 *
 * - a session only for a login whose person, membership and organization are all active now;
 * - a reset link only for such a login, and at most RATE_LIMITS.resetLinksPerAccount of them per
 *   window. Over the cap the request is dropped silently: the caller was answered long before
 *   (the request runs in the background), and the person already holds that many links, each valid
 *   for the whole window, so withholding one more denies them nothing.
 *
 * Eligibility comes from prudent_login_eligible(), a SECURITY DEFINER function that returns a
 * boolean and is executable by prudent_auth only. A refusal looks exactly like a wrong password or
 * an unknown email to the caller.
 */
@Injectable()
export class AuthAccessPolicy {
  private readonly logger = new Logger(AuthAccessPolicy.name);

  constructor(
    @Inject(AUTH_POOL) private readonly pool: Pool,
    private readonly limiter: RateLimiterService,
  ) {}

  async mayHoldSession(authUserId: unknown): Promise<boolean> {
    const ok = await this.eligible(authUserId);
    if (!ok) this.logger.log({ authUserId }, 'session refused: the person has no active membership');
    return ok;
  }

  async mayIssueResetLink(authUserId: unknown): Promise<boolean> {
    if (!(await this.eligible(authUserId))) {
      this.logger.log({ authUserId }, 'reset link withheld: the person has no active membership');
      return false;
    }
    const rule = RATE_LIMITS.resetLinksPerAccount;
    const { hits } = await this.limiter.record(`reset:account:${String(authUserId)}`, rule.windowSeconds);
    if (hits > rule.limit) {
      this.logger.warn({ authUserId }, 'reset link withheld: per-account limit reached');
      return false;
    }
    return true;
  }

  /** A completed reset retires every other link still outstanding for the same login. */
  async afterPasswordReset(authUserId: string): Promise<void> {
    await this.pool.query('DELETE FROM auth_verification WHERE value = $1', [authUserId]);
  }

  private async eligible(authUserId: unknown): Promise<boolean> {
    if (typeof authUserId !== 'string' || !UUID.test(authUserId)) return false;
    const { rows } = await this.pool.query<{ ok: boolean }>('SELECT prudent_login_eligible($1::uuid) AS ok', [
      authUserId,
    ]);
    return rows[0]?.ok === true;
  }
}
