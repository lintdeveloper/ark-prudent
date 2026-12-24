import type { Role } from '@ark-prudent/auth';

export type RouteAccess = { isPublic: boolean; requiredRoles: readonly Role[] | '*' | undefined };
export type AccessVerdict = 'allow' | 'deny_unauthenticated' | 'deny_undeclared' | 'deny_role';

/**
 * Route-level access, DEFAULT-DENY. An authenticated route that declares no roles is refused, so a
 * new endpoint someone forgot to annotate is closed rather than open to every tenant user.
 */
export function evaluateRouteAccess(
  route: RouteAccess,
  actorRoles: readonly Role[] | undefined,
): AccessVerdict {
  if (route.isPublic) return 'allow';
  if (!actorRoles) return 'deny_unauthenticated';
  if (route.requiredRoles === '*') return 'allow';
  if (!route.requiredRoles || route.requiredRoles.length === 0) return 'deny_undeclared';
  return route.requiredRoles.some((r) => actorRoles.includes(r)) ? 'allow' : 'deny_role';
}
