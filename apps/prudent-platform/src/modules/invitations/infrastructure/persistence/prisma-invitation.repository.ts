import { Injectable } from '@nestjs/common';
import type { Role } from '@ark-prudent/auth';
import type { OrganizationType } from '@ark-prudent/contracts';
import { Prisma, type Tx } from '@ark-prudent/database';
import { Invitation, type InvitationSnapshot, type StoredStatus } from '../../domain/model';
import type { IInvitationRepository } from '../../domain/repositories';
import type { InvitationId } from '../../domain/value-objects';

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

const toSnapshot = (r: Row): InvitationSnapshot => ({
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

/** The Invitation aggregate over PostgreSQL. */
@Injectable()
export class PrismaInvitationRepository implements IInvitationRepository {
  async findByIdForUpdate(id: InvitationId, tx: Tx): Promise<Invitation | null> {
    const [row] = await tx.$queryRaw<
      Row[]
    >`SELECT ${COLUMNS} FROM invitations WHERE id = ${id.value}::uuid FOR UPDATE`;
    return row ? Invitation.fromPersistence(toSnapshot(row)) : null;
  }

  async createInTransaction(invitation: Invitation, tx: Tx): Promise<boolean> {
    const s = invitation.toSnapshot();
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

  async saveInTransaction(invitation: Invitation, tx: Tx): Promise<void> {
    const s = invitation.toSnapshot();
    await tx.$executeRaw`
      UPDATE invitations
         SET token_hash = ${s.tokenHash}, expires_at = ${s.expiresAt}, status = ${s.status},
             revoked_by_user_id = ${s.revokedByUserId}::uuid, revoked_at = ${s.revokedAt},
             updated_at = ${s.updatedAt}
       WHERE id = ${s.id}::uuid`;
  }
}
