import { SetMetadata } from '@nestjs/common';
import type { Role } from '@ark-prudent/auth';

export const REQUIRED_ROLES = 'prudent:requiredRoles';
export type RouteRequirement = readonly Role[] | 'member' | 'session';

/**
 * Coarse surface access: which members may call this route, by their MEMBERSHIP role (ADR-023,
 * ADR-013). Record-level access is enforced where the data is queried.
 */
export const RequireRoles = (...roles: [Role, ...Role[]]) => SetMetadata(REQUIRED_ROLES, roles);
/** Any member of an organization in the workspace, whatever their role. */
export const AnyAuthenticated = () => SetMetadata(REQUIRED_ROLES, 'member');
/**
 * A valid session is enough; no membership is needed. Only for acting on the session itself
 * (sign-out), so a person whose access was suspended can still end their session.
 */
export const SessionOnly = () => SetMetadata(REQUIRED_ROLES, 'session');
