import { Inject, Injectable } from '@nestjs/common';
import type { Session } from '@ark-prudent/contracts';
import { isAPIError } from 'better-auth/api';
import { PLATFORM_CONFIG, type PlatformConfig } from '../../config/config';
import { ApiException } from '../../infrastructure/api-exception';
import { type Auth, BETTER_AUTH, CLIENT_IP_HEADER } from './infrastructure/better-auth';
import { RATE_LIMITS, RateLimiterService, emailKey } from './infrastructure/rate-limiter.service';

export type CallerInfo = { ip: string; userAgent?: string };

/**
 * Sign-in, sign-out and password reset, over Better Auth's server-side API. Every public entry point
 * is rate-limited per client IP AND per account (by a hash of the email), so neither one address
 * nor many addresses can guess a password quickly. Limits back off; they never lock an account.
 */
@Injectable()
export class AuthService {
  constructor(
    @Inject(BETTER_AUTH) private readonly auth: Auth,
    @Inject(PLATFORM_CONFIG) private readonly config: PlatformConfig,
    private readonly limiter: RateLimiterService,
  ) {}

  private ipLimit() {
    return {
      limit: this.config.AUTH_RATE_LIMIT_PER_IP,
      windowSeconds: RATE_LIMITS.publicPerIp.windowSeconds,
    };
  }

  async signIn(email: string, password: string, caller: CallerInfo): Promise<Session> {
    await this.limiter.hit(`signin:ip:${caller.ip}`, this.ipLimit());
    const failures = `signin:failures:${emailKey(email)}`;
    await this.limiter.check(failures, RATE_LIMITS.signInFailuresPerEmail);
    try {
      const session = await this.openSession(email, password, caller);
      await this.limiter.clear(failures);
      return session;
    } catch (e) {
      if (e instanceof ApiException && e.code === 'invalid_credentials')
        await this.limiter.record(failures, RATE_LIMITS.signInFailuresPerEmail.windowSeconds);
      throw e;
    }
  }

  /**
   * Sign in WITHOUT the rate limits: for the invitation flow, which has just created this password
   * and is itself rate-limited. Not reachable from a client-supplied password.
   */
  async openSession(email: string, password: string, caller: CallerInfo): Promise<Session> {
    let result;
    try {
      result = await this.auth.api.signInEmail({
        body: { email, password },
        headers: this.callerHeaders(caller),
        returnHeaders: true,
      });
    } catch (e) {
      // Unknown email and wrong password are one answer, so the endpoint does not reveal accounts.
      if (isAPIError(e) && (e.statusCode === 401 || e.statusCode === 403))
        throw new ApiException('invalid_credentials');
      throw e;
    }
    const token = result.headers.get('set-auth-token');
    if (!token) throw new Error('Better Auth did not return a signed session token');
    const found = await this.auth.api.getSession({
      headers: new Headers({ authorization: `Bearer ${token}` }),
    });
    if (!found) throw new Error('a session that was just created could not be read back');
    return {
      token,
      expiresAt: new Date(found.session.expiresAt).toISOString(),
      user: { email: found.user.email, displayName: found.user.name },
    };
  }

  async signOut(bearer: string): Promise<void> {
    await this.auth.api.signOut({ headers: new Headers({ authorization: `Bearer ${bearer}` }) });
  }

  async requestPasswordReset(email: string, caller: CallerInfo): Promise<void> {
    await this.limiter.hit(`reset:ip:${caller.ip}`, this.ipLimit());
    await this.limiter.hit(`reset:email:${emailKey(email)}`, RATE_LIMITS.resetPerEmail);
    // Answers the same whether or not the account exists; the email (if any) goes via the outbox.
    await this.auth.api.requestPasswordReset({ body: { email }, headers: this.callerHeaders(caller) });
  }

  async confirmPasswordReset(token: string, password: string, caller: CallerInfo): Promise<void> {
    await this.limiter.hit(`reset-confirm:ip:${caller.ip}`, this.ipLimit());
    try {
      await this.auth.api.resetPassword({ body: { token, newPassword: password } });
    } catch (e) {
      if (isAPIError(e) && e.statusCode === 400) throw new ApiException('reset_link_unavailable');
      throw e;
    }
  }

  private callerHeaders(caller: CallerInfo): Headers {
    const h = new Headers({ [CLIENT_IP_HEADER]: caller.ip });
    if (caller.userAgent) h.set('user-agent', caller.userAgent.slice(0, 512));
    return h;
  }
}
