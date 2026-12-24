import type { Role } from '@ark-prudent/auth';
import { type OrganizationKind, ProblemCode } from '@ark-prudent/contracts';

/** What the database says about the caller: user, membership and organization in one row. */
export type MembershipRow = {
  userId: string;
  displayName: string;
  userStatus: string;
  membershipId: string | null;
  membershipStatus: string | null;
  role: string | null;
  effectiveFrom: Date | string | null;
  effectiveTo: Date | string | null;
  organizationId: string | null;
  organizationKind: string | null;
  organizationName: string | null;
  organizationStatus: string | null;
};

export type Member = {
  userId: string;
  externalId: string;
  displayName: string;
  role: Role;
  organization: { id: string; kind: OrganizationKind; name: string; status: 'active' };
};

export type MembershipVerdict = { ok: true; member: Member } | { ok: false; code: string; detail: string };

/**
 * Decide whether the authenticated user may act, and as which organization. The organization
 * comes ONLY from the persisted membership; nothing the client sends can choose it.
 *
 * The token's roles gate routes; the membership's role is the authority. They must agree: a token
 * claiming `prudent_admin` for a user whose membership says `investor` is refused, so a mis-issued
 * token cannot lift an external user into the Prudent book.
 */
export function evaluateMembership(
  externalId: string,
  row: MembershipRow | undefined,
  tokenRoles: readonly Role[],
  now: Date,
): MembershipVerdict {
  if (!row || !row.membershipId || !row.organizationId || !row.role || !row.organizationKind)
    return {
      ok: false,
      code: ProblemCode.MembershipRequired,
      detail: 'No organization membership for this user',
    };
  if (row.userStatus !== 'active')
    return { ok: false, code: ProblemCode.MembershipInactive, detail: 'The user is suspended' };
  if (row.membershipStatus !== 'active')
    return {
      ok: false,
      code: ProblemCode.MembershipInactive,
      detail: `The membership is ${row.membershipStatus}`,
    };
  if (row.effectiveFrom && new Date(row.effectiveFrom) > now)
    return { ok: false, code: ProblemCode.MembershipInactive, detail: 'The membership has not started' };
  if (row.effectiveTo && new Date(row.effectiveTo) <= now)
    return { ok: false, code: ProblemCode.MembershipInactive, detail: 'The membership has ended' };
  if (row.organizationStatus !== 'active')
    return { ok: false, code: ProblemCode.MembershipInactive, detail: 'The organization is suspended' };
  if (!tokenRoles.includes(row.role as Role))
    return {
      ok: false,
      code: ProblemCode.RoleMismatch,
      detail: 'The token does not carry the membership role',
    };
  return {
    ok: true,
    member: {
      userId: row.userId,
      externalId,
      displayName: row.displayName,
      role: row.role as Role,
      organization: {
        id: row.organizationId,
        kind: row.organizationKind as OrganizationKind,
        name: row.organizationName ?? '',
        status: 'active',
      },
    },
  };
}

export const PRUDENT_STAFF: readonly Role[] = ['prudent_admin', 'prudent_analyst', 'prudent_verifier'];
export const PRUDENT_OPERATORS: readonly Role[] = ['prudent_admin', 'prudent_analyst'];
export const ALL_ROLES: readonly Role[] = [...PRUDENT_STAFF, 'investor', 'investee'];
