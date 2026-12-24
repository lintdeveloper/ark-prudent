import type { Tx } from '@ark-prudent/database';
import type { Invitation } from '../model';
import type { InvitationId } from '../value-objects';

export const INVITATION_REPOSITORY = Symbol('INVITATION_REPOSITORY');

/**
 * Loads and stores the Invitation aggregate, in the caller's tenant transaction, so row-level
 * security still decides what is visible and writable (writes only from a Prudent context).
 */
export interface IInvitationRepository {
  /** Locks the row, so a concurrent resend and revoke cannot both act on the same pending state. */
  findByIdForUpdate(id: InvitationId, tx: Tx): Promise<Invitation | null>;

  /**
   * Inserts a new invitation. Returns false when the email already has a pending invitation in this
   * tenant: decided by the unique index, so two admins inviting one person at once get one insert
   * and one false, never an error.
   */
  createInTransaction(invitation: Invitation, tx: Tx): Promise<boolean>;

  /** Writes back what resend and revoke can change. Acceptance is the database function's job. */
  saveInTransaction(invitation: Invitation, tx: Tx): Promise<void>;
}
