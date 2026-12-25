import type { Role } from '@ark-prudent/auth';
import type { RouteRequirement } from '../decorators/require-roles.decorator';

export type RouteAccess = { isPublic: boolean; requirement: RouteRequirement | undefined };
export type AccessVerdict = 'allow' | 'deny_unauthenticated' | 'deny_undeclared' | 'needs_member';
export type RoleVerdict = 'allow' | 'deny_role';

/**
 * Route-level access, DEFAULT-DENY, in two steps. First, before any database work: is the route
 * public, is there a session, and did the route declare who may call it? A route that declares
 * nothing is refused, so an endpoint someone forgot to annotate is closed rather than open.
 */
export function evaluateRouteAccess(route: RouteAccess, authenticated: boolean): AccessVerdict {
  if (route.isPublic) return 'allow';
  if (!authenticated) return 'deny_unauthenticated';
  if (route.requirement === 'session') return 'allow';
  if (route.requirement === undefined || (Array.isArray(route.requirement) && route.requirement.length === 0))
    return 'deny_undeclared';
  return 'needs_member';
}

/** Second, once the membership is resolved from the database: does its role fit the route? */
export function evaluateRole(requirement: RouteRequirement, memberRole: Role): RoleVerdict {
  if (requirement === 'member' || requirement === 'session') return 'allow';
  return requirement.includes(memberRole) ? 'allow' : 'deny_role';
}
