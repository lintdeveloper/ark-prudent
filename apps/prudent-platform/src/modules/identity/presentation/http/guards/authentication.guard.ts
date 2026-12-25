import { isAPIError } from 'better-auth/api';
import { type CanActivate, type ExecutionContext, Inject, Injectable, Logger } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { brandActor } from '@ark-prudent/auth';
import { PLATFORM_CONFIG, type PlatformConfig } from '../../../../../config/config';
import { ApiException } from '../../../../../infrastructure/api-exception';
import { type Auth, BETTER_AUTH } from '../../../infrastructure/better-auth';
import type { RequestWithActor } from '../decorators/current-actor.decorator';
import { IS_PUBLIC } from '../decorators/public.decorator';
import { exceedsAbsoluteLifetime } from '../../../domain/session-age';

/** A signed Better Auth session token: `<token>.<base64url HMAC>`. Anything else is refused unread. */
const BEARER = /^Bearer ([A-Za-z0-9._~+/=%-]{20,512})$/;

/**
 * Global guard: resolves `Authorization: Bearer <session token>` into an ActorContext by looking the
 * session up in the database on EVERY request (no cache), so sign-out, a password reset or an admin
 * revocation takes effect on the next call. Routes are authenticated by default; `@Public()` is the
 * only way out.
 */
@Injectable()
export class AuthenticationGuard implements CanActivate {
  private readonly logger = new Logger(AuthenticationGuard.name);

  constructor(
    private readonly reflector: Reflector,
    @Inject(BETTER_AUTH) private readonly auth: Auth,
    @Inject(PLATFORM_CONFIG) private readonly config: PlatformConfig,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, [ctx.getHandler(), ctx.getClass()])) return true;
    const req = ctx
      .switchToHttp()
      .getRequest<RequestWithActor & { headers: Record<string, string | undefined> }>();
    const match = BEARER.exec(req.headers.authorization ?? '');
    if (!match?.[1]) throw new ApiException('unauthenticated');

    let found;
    try {
      found = await this.auth.api.getSession({
        headers: new Headers({ authorization: `Bearer ${match[1]}` }),
      });
    } catch (e) {
      // A session deleted while it is being refreshed (sign-out or a reset in a parallel request)
      // makes Better Auth throw UNAUTHORIZED. That is an ended session, not a server fault.
      if (isAPIError(e) && e.statusCode === 401) throw new ApiException('unauthenticated');
      throw e;
    }
    if (!found) throw new ApiException('unauthenticated');

    const { session, user } = found;
    if (
      exceedsAbsoluteLifetime(new Date(session.createdAt), new Date(), this.config.SESSION_ABSOLUTE_HOURS)
    ) {
      await (await this.auth.$context).internalAdapter.deleteSession(session.token);
      this.logger.log({ sessionId: session.id }, 'session revoked at its absolute lifetime');
      throw new ApiException('unauthenticated');
    }
    const tenantId = (user as { tenantId?: unknown }).tenantId;
    if (typeof tenantId !== 'string') throw new ApiException('unauthenticated');

    req.actor = brandActor({
      externalId: user.id,
      tenantId,
      sessionId: session.id,
      authenticatedAt: new Date(session.createdAt),
    });
    req.sessionBearer = match[1];
    return true;
  }
}
