import { Injectable } from '@nestjs/common';
import type { Role } from '@ark-prudent/auth';
import type { OrganizationType } from '@ark-prudent/contracts';
import { Prisma, type Tx } from '@ark-prudent/database';
import { Invitation, type InvitationState, type StoredStatus } from './domain/invitation';

type Row = {
  id: string;
  tenant_id: string;
  email: string;
  display_name: string;
  organization_id: string;
  organization_type: OrganizationType;
  role: Role;
  token_hash: string;
  status: StoredStatus;
  expires_at: Date;
  invited_by_user_id: string;
  accepted_user_id: string | null;
  accepted_at: Date | null;
  revoked_by_user_id: string | null;
  revoked_at: Date | null;
  created_at: Date;
  updated_at: Date;
};

const COLUMNS = Prisma.sql`id::text, tenant_id::text, email, display_name, organization_id::text, organization_type,
  role, token_hash, status, expires_at, invited_by_user_id::text, accepted_user_id::text, accepted_at,
  revoked_by_user_id::text, revoked_at, created_at, updated_at`;

const toState = (r: Row): InvitationState => ({
  id: r.id,
  tenantId: r.tenant_id,
  email: r.email,
  displayName: r.display_name,
  organizationId: r.organization_id,
  organizationType: r.organization_type,
  role: r.role,
  tokenHash: r.token_hash,
  status: r.status,
  expiresAt: r.expires_at,
  invitedByUserId: r.invited_by_user_id,
  acceptedUserId: r.accepted_user_id,
  acceptedAt: r.accepted_at,
  revokedByUserId: r.revoked_by_user_id,
  revokedAt: r.revoked_at,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

/**
 * Loads and stores the Invitation aggregate. Runs inside the caller's tenant transaction, so row-level
 * security still decides what is visible and writable (writes only from a Prudent context).
 */
@Injectable()
export class InvitationRepository {
  /** Locks the row, so a concurrent resend and revoke cannot both act on the same pending state. */
  async findForUpdate(tx: Tx, id: string): Promise<Invitation | undefined> {
    const [row] = await tx.$queryRaw<
      Row[]
    >`SELECT ${COLUMNS} FROM invitations WHERE id = ${id}::uuid FOR UPDATE`;
    return row ? Invitation.restore(toState(row)) : undefined;
  }

  /**
   * Inserts a new invitation. Returns false when the email already has a pending invitation in this
   * tenant: decided by the unique index, so two admins inviting one person at once get one 201 and one
   * 409, never a 500.
   */
  async insert(tx: Tx, invitation: Invitation): Promise<boolean> {
    const s = invitation.snapshot();
    const rows = await tx.$queryRaw<unknown[]>`
      INSERT INTO invitations (id, tenant_id, email, display_name, organization_id, organization_type, role,
                               token_hash, status, expires_at, invited_by_user_id, created_at, updated_at)
      VALUES (${s.id}::uuid, ${s.tenantId}::uuid, ${s.email}, ${s.displayName}, ${s.organizationId}::uuid,
              ${s.organizationType}, ${s.role}, ${s.tokenHash}, ${s.status}, ${s.expiresAt},
              ${s.invitedByUserId}::uuid, ${s.createdAt}, ${s.updatedAt})
      ON CONFLICT (tenant_id, email) WHERE status = 'pending' DO NOTHING
      RETURNING id`;
    return rows.length > 0;
  }

  /** Writes back what resend and revoke can change. Acceptance is the database function's job. */
  async update(tx: Tx, invitation: Invitation): Promise<void> {
    const s = invitation.snapshot();
    await tx.$executeRaw`
      UPDATE invitations
         SET token_hash = ${s.tokenHash}, expires_at = ${s.expiresAt}, status = ${s.status},
             revoked_by_user_id = ${s.revokedByUserId}::uuid, revoked_at = ${s.revokedAt},
             updated_at = ${s.updatedAt}
       WHERE id = ${s.id}::uuid`;
  }
}
