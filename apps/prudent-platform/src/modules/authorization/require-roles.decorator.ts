import { SetMetadata } from '@nestjs/common';
import type { Role } from '@ark-prudent/auth';

export const REQUIRED_ROLES = 'prudent:requiredRoles';
/** Coarse surface access: which kind of user may call this route. Record-level access is enforced where the data is queried. */
export const RequireRoles = (...roles: [Role, ...Role[]]) => SetMetadata(REQUIRED_ROLES, roles);
/** Any authenticated actor may call this route. An explicit declaration, so default-deny still holds for routes that say nothing. */
export const AnyAuthenticated = () => SetMetadata(REQUIRED_ROLES, '*');
