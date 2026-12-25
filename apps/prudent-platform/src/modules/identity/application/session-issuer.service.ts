import { Inject, Injectable } from '@nestjs/common';
import type { Session } from '@ark-prudent/contracts';
import { isAPIError } from 'better-auth/api';
import { PLATFORM_CONFIG, type PlatformConfig } from '../../../config/config';
import { ApiException } from '../../../infrastructure/api-exception';
import { type Auth, BETTER_AUTH, CLIENT_IP_HEADER } from '../infrastructure/better-auth';
import { RATE_LIMITS } from '../infrastructure/rate-limiter.service';

/** Who is calling, as far as the HTTP layer can tell: the client IP and its user agent. */
export type CallerInfo = { ip: string; userAgent?: string };

/** The headers Better Auth records on a session: the caller's IP and (bounded) user agent. */
export function callerHeaders(caller: CallerInfo): Headers {
  const h = new Headers({ [CLIENT_IP_HEADER]: caller.ip });
  if (caller.userAgent) h.set('user-agent', caller.userAgent.slice(0, 512));
  return h;
}

/** The per-IP limit every public auth entry point takes, from configuration. */
export function ipLimit(config: PlatformConfig) {
  return { limit: config.AUTH_RATE_LIMIT_PER_IP, windowSeconds: RATE_LIMITS.publicPerIp.windowSeconds };
}

/**
 * Opens a session over Better Auth's server-side API and reads it back. Shared by sign-in (which
 * puts its rate limits around it) and the invitation flow (which has just created this password and
 * is itself rate-limited). Not reachable from a client-supplied password without one of those.
 */
@Injectable()
export class SessionIssuer {
  constructor(
    @Inject(BETTER_AUTH) private readonly auth: Auth,
    @Inject(PLATFORM_CONFIG) readonly config: PlatformConfig,
  ) {}

  async openSession(email: string, password: string, caller: CallerInfo): Promise<Session> {
    let result;
    try {
      result = await this.auth.api.signInEmail({
        body: { email, password },
        headers: callerHeaders(caller),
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
}
