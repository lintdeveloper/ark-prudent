import { type CanActivate, type ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ApiException } from '../../../../../infrastructure/api-exception';
import type { RequestWithActor } from '../../../../identity/presentation/http/decorators/current-actor.decorator';
import { IS_PUBLIC } from '../../../../identity/presentation/http/decorators/public.decorator';
import { MembershipService } from '../../../../organizations/application/membership.service';
import { REQUIRED_ROLES, type RouteRequirement } from '../decorators/require-roles.decorator';
import { evaluateRole, evaluateRouteAccess } from './role-access';

/**
 * Global guard, registered after AuthenticationGuard. The role comes from the caller's MEMBERSHIP,
 * read from the database on every request; a session carries no roles (ADR-013, ADR-023).
 */
@Injectable()
export class AuthorizationGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly memberships: MembershipService,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const targets = [ctx.getHandler(), ctx.getClass()];
    const requirement = this.reflector.getAllAndOverride<RouteRequirement>(REQUIRED_ROLES, targets);
    const actor = ctx.switchToHttp().getRequest<RequestWithActor>().actor;
    const verdict = evaluateRouteAccess(
      { isPublic: this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, targets) ?? false, requirement },
      actor !== undefined,
    );
    if (verdict === 'allow') return true;
    if (verdict === 'deny_unauthenticated') throw new ApiException('unauthenticated');
    if (verdict === 'deny_undeclared') throw new ApiException('forbidden');
    // Throws membership_required / membership_inactive when there is no usable membership.
    const member = await this.memberships.resolve(actor!);
    if (evaluateRole(requirement, member.role) === 'allow') return true;
    throw new ApiException('forbidden');
  }
}
