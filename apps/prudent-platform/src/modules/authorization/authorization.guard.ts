import {
  type CanActivate,
  type ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Role } from '@ark-prudent/auth';
import type { RequestWithActor } from '../identity/current-actor.decorator';
import { IS_PUBLIC } from '../identity/public.decorator';
import { REQUIRED_ROLES } from './require-roles.decorator';
import { evaluateRouteAccess } from './role-access';

/** Global guard, registered after AuthenticationGuard. */
@Injectable()
export class AuthorizationGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(ctx: ExecutionContext): boolean {
    const targets = [ctx.getHandler(), ctx.getClass()];
    const verdict = evaluateRouteAccess(
      {
        isPublic: this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, targets) ?? false,
        requiredRoles: this.reflector.getAllAndOverride<Role[] | '*'>(REQUIRED_ROLES, targets),
      },
      ctx.switchToHttp().getRequest<RequestWithActor>().actor?.roles,
    );
    if (verdict === 'allow') return true;
    if (verdict === 'deny_unauthenticated') throw new UnauthorizedException();
    throw new ForbiddenException();
  }
}
