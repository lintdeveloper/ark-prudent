import {
  type CanActivate,
  type ExecutionContext,
  Inject,
  Injectable,
  Logger,
  Optional,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import {
  type ActorContext,
  AuthenticationError,
  type DevTokenIssuer,
  createAccessTokenVerifier,
} from '@ark-prudent/auth';
import { PLATFORM_CONFIG, type PlatformConfig } from '../../config/config';
import type { RequestWithActor } from './current-actor.decorator';
import { DEV_TOKEN_ISSUER_PROVIDER } from './dev-auth/dev-auth.tokens';
import { IS_PUBLIC } from './public.decorator';

/**
 * Global guard: resolves the bearer token into an ActorContext, or answers 401. Routes are
 * authenticated by default; `@Public()` is the only way out. With no identity provider configured
 * (allowed only in development/test, enforced by config) every protected route refuses.
 */
@Injectable()
export class AuthenticationGuard implements CanActivate {
  private readonly logger = new Logger(AuthenticationGuard.name);
  private readonly verify?: (token: string) => Promise<ActorContext>;

  constructor(
    private readonly reflector: Reflector,
    @Inject(PLATFORM_CONFIG) config: PlatformConfig,
    @Optional() @Inject(DEV_TOKEN_ISSUER_PROVIDER) devIssuer?: DevTokenIssuer,
  ) {
    if (devIssuer) {
      // Development only (registered by IdentityModule under the APP_ENV allowlist). Same verifier,
      // same claims contract as production; only the key source differs.
      this.verify = createAccessTokenVerifier({
        issuer: devIssuer.issuer,
        audience: 'prudent-platform',
        keys: { jwks: devIssuer.jwks },
      });
    } else if (config.AUTH_ISSUER && config.AUTH_JWKS_URL) {
      this.verify = createAccessTokenVerifier({
        issuer: config.AUTH_ISSUER,
        audience: 'prudent-platform',
        keys: { jwksUrl: new URL(config.AUTH_JWKS_URL) },
      });
    } else {
      this.logger.warn('No identity provider configured: every protected route will answer 401.');
    }
  }

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, [ctx.getHandler(), ctx.getClass()])) return true;
    const req = ctx
      .switchToHttp()
      .getRequest<RequestWithActor & { headers: Record<string, string | undefined> }>();
    const match = /^Bearer ([A-Za-z0-9._~+/-]+=*)$/.exec(req.headers.authorization ?? '');
    if (!match?.[1] || !this.verify) throw new UnauthorizedException();
    try {
      req.actor = await this.verify(match[1]);
      return true;
    } catch (e) {
      if (e instanceof AuthenticationError) throw new UnauthorizedException();
      throw e;
    }
  }
}
