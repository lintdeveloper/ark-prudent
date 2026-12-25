import { randomUUID } from 'node:crypto';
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
    tenantId: string;
    email: string;
    displayName: string;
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
  const created = await tx.$queryRaw<unknown[]>`
    INSERT INTO auth_user (id, tenant_id, name, email, email_verified)
    VALUES (${input.authUserId}::uuid, ${input.tenantId}::uuid, ${input.displayName}, ${input.email}, true)
    ON CONFLICT (email) DO NOTHING
    RETURNING id`;
  if (created.length === 0) return 'already_member';
  await tx.$executeRaw`
    INSERT INTO auth_account (id, user_id, account_id, provider_id, password)
    VALUES (${randomUUID()}::uuid, ${input.authUserId}::uuid, ${input.authUserId}, 'credential', ${input.passwordHash})`;
  return accepted;
}
