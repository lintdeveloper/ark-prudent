import type { Role } from '@ark-prudent/auth';
import type { OrganizationType } from '@ark-prudent/contracts';
import { ApiException } from '../../../infrastructure/api-exception';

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
  organizationType: string | null;
  organizationName: string | null;
  organizationStatus: string | null;
  organizationCreatedAt?: Date | string | null;
};

export type Member = {
  userId: string;
  externalId: string;
  displayName: string;
  role: Role;
  organization: { id: string; type: OrganizationType; name: string; status: 'active'; createdAt: string };
};

export type MembershipVerdict =
  | { ok: true; member: Member }
  | { ok: false; code: 'membership_required' | 'membership_inactive'; detail: string };

/**
 * Decide whether the authenticated user may act, and as which organization and role. Both come ONLY
 * from the persisted membership: a session carries no roles, and nothing the client sends can choose
 * an organization (ADR-013, ADR-023).
 */
export function evaluateMembership(
  externalId: string,
  row: MembershipRow | undefined,
  now: Date,
): MembershipVerdict {
  if (!row || !row.membershipId || !row.organizationId || !row.role || !row.organizationType)
    return {
      ok: false,
      code: 'membership_required',
      detail: 'No organization membership for this user',
    };
  if (row.userStatus !== 'active')
    return { ok: false, code: 'membership_inactive', detail: 'The user is suspended' };
  if (row.membershipStatus !== 'active')
    return {
      ok: false,
      code: 'membership_inactive',
      detail: `The membership is ${row.membershipStatus}`,
    };
  if (row.effectiveFrom && new Date(row.effectiveFrom) > now)
    return { ok: false, code: 'membership_inactive', detail: 'The membership has not started' };
  if (row.effectiveTo && new Date(row.effectiveTo) <= now)
    return { ok: false, code: 'membership_inactive', detail: 'The membership has ended' };
  if (row.organizationStatus !== 'active')
    return {
      ok: false,
      code: 'membership_inactive',
      detail: `The organization is ${row.organizationStatus ?? 'not available'}`,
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
        type: row.organizationType as OrganizationType,
        name: row.organizationName ?? '',
        status: 'active',
        createdAt: row.organizationCreatedAt ? new Date(row.organizationCreatedAt).toISOString() : '',
      },
    },
  };
}

export const PRUDENT_STAFF: readonly Role[] = ['prudent_admin', 'prudent_analyst', 'prudent_verifier'];
export const PRUDENT_OPERATORS: readonly Role[] = ['prudent_admin', 'prudent_analyst'];
export const ALL_ROLES: readonly Role[] = [...PRUDENT_STAFF, 'investor', 'investee'];

/** Writes to the book need a Prudent operator acting for Prudent. The route guard checks the role too. */
export function requirePrudentOperator(member: Member): void {
  if (member.organization.type !== 'prudent' || !PRUDENT_OPERATORS.includes(member.role))
    throw new ApiException('forbidden', { message: 'Only Prudent operators can do this.' });
}

/** Suspending, reactivating and archiving an organization is a Prudent administrator's decision. */
export function requirePrudentAdmin(member: Member): void {
  if (member.organization.type !== 'prudent' || member.role !== 'prudent_admin')
    throw new ApiException('forbidden', { message: 'Only a Prudent administrator can do this.' });
}

/** Verifying and publishing monitoring work needs Prudent staff who review: an admin or a verifier. */
export const PRUDENT_REVIEWERS: readonly Role[] = ['prudent_admin', 'prudent_verifier'];

export function requirePrudentReviewer(member: Member): void {
  if (member.organization.type !== 'prudent' || !PRUDENT_REVIEWERS.includes(member.role))
    throw new ApiException('forbidden', { message: 'Only Prudent verifiers can do this.' });
}

/** Handling alerts needs Prudent staff of any role. */
export function requirePrudentStaff(member: Member): void {
  if (member.organization.type !== 'prudent' || !PRUDENT_STAFF.includes(member.role))
    throw new ApiException('forbidden', { message: 'Only Prudent staff can do this.' });
}

/** Responding to a recommendation is the investee's, and only the investee's. */
export function requireInvestee(member: Member): void {
  if (member.organization.type !== 'investee' || member.role !== 'investee')
    throw new ApiException('forbidden', { message: 'Only the investee can respond to a recommendation.' });
}
