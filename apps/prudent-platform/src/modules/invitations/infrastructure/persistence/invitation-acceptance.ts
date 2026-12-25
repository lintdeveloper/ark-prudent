import type { Tx } from '@ark-prudent/database';

export type AcceptedInvitation = { invitation_id: string; user_id: string; membership_id: string };

/**
 * Consume the invitation and create the login, the user and the membership, inside the caller's
 * transaction. Returns `unavailable` when the link is no longer usable and `already_member` when
 * the email already has a login anywhere; the caller rolls back on either.
 */
export async function acceptInTransaction(
  tx: Tx,
  input: {
    tokenHash: string;
    authUserId: string;
    email: string;
    passwordHash: string;
  },
): Promise<AcceptedInvitation | 'unavailable' | 'already_member'> {
  // The function locks the invitation FIRST: a second, simultaneous accept waits on that lock
  // and then finds it used (410), instead of racing ahead to another check.
  const [accepted] = await tx.$queryRaw<AcceptedInvitation[]>`
    SELECT invitation_id::text, user_id::text, membership_id::text
      FROM prudent_accept_invitation(${input.tokenHash}, ${input.authUserId}::uuid, ${input.email})`;
  if (!accepted) return 'unavailable';
  // One login per email, across every tenant. If one exists (or is being created right now by a
  // parallel accept elsewhere), the unique key decides and everything above rolls back. The answer
  // goes to whoever holds this link, i.e. the owner of the email, so it reveals nothing to them.
  // The login is created by a SECURITY DEFINER function, because this role has no privilege on the
  // authentication tables (ADR-036). It takes the name and email from the invitation this
  // transaction just accepted, never from the caller.
  const [login] = await tx.$queryRaw<{ outcome: 'created' | 'exists' | 'unavailable' }[]>`
    SELECT prudent_create_invited_login(${input.tokenHash}, ${input.authUserId}::uuid, ${input.passwordHash}) AS outcome`;
  if (login?.outcome === 'exists') return 'already_member';
  if (login?.outcome !== 'created') return 'unavailable';
  return accepted;
}
