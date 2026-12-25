import type { Tx } from '@ark-prudent/database';
import type { OrganizationMembership } from '../model/membership.aggregate';
import type { MembershipId } from '../value-objects/membership-id';

export const MEMBERSHIP_REPOSITORY = Symbol('MEMBERSHIP_REPOSITORY');

export type MembershipWriteResult = 'ok' | 'last_admin';

export interface IMembershipRepository {
  /** Locked for the rest of the transaction; null if it does not exist in this tenant. */
  findByIdForUpdate(id: MembershipId, tx: Tx): Promise<OrganizationMembership | null>;
  saveInTransaction(membership: OrganizationMembership, tx: Tx): Promise<MembershipWriteResult>;
  /** Signs the person out everywhere and retires their unused reset links. */
  revokeSessions(userId: string, tx: Tx): Promise<number>;
  /** The same for every member of an organization (it was suspended or archived). */
  revokeOrganizationSessions(organizationId: string, tx: Tx): Promise<number>;
}
