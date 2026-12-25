import { Injectable } from '@nestjs/common';
import type { Role } from '@ark-prudent/auth';
import type { OrganizationType } from '@ark-prudent/contracts';
import type { Tx } from '@ark-prudent/database';
import { type MembershipStatus, OrganizationMembership } from '../../domain/model/membership.aggregate';
import type {
  IMembershipRepository,
  MembershipWriteResult,
} from '../../domain/repositories/membership.repository';
import type { MembershipId } from '../../domain/value-objects/membership-id';

@Injectable()
export class PrismaMembershipRepository implements IMembershipRepository {
  async findByIdForUpdate(id: MembershipId, tx: Tx): Promise<OrganizationMembership | null> {
    const [row] = await tx.$queryRaw<
      {
        id: string;
        userId: string;
        organizationId: string;
        organizationType: OrganizationType;
        role: Role;
        status: MembershipStatus;
        statusReason: string | null;
        statusChangedByUserId: string | null;
      }[]
    >`
      SELECT id::text, user_id::text AS "userId", organization_id::text AS "organizationId",
             organization_type AS "organizationType", role, status, status_reason AS "statusReason",
             status_changed_by_user_id::text AS "statusChangedByUserId"
        FROM organization_memberships WHERE id = ${id.value}::uuid FOR UPDATE`;
    return row ? OrganizationMembership.fromPersistence(row) : null;
  }

  async saveInTransaction(m: OrganizationMembership, tx: Tx): Promise<MembershipWriteResult> {
    const s = m.toSnapshot();
    try {
      // The trigger stamps status_changed_at and closes the window on ending.
      await tx.$executeRaw`
        UPDATE organization_memberships
           SET role = ${s.role}, status = ${s.status}, status_reason = ${s.statusReason},
               status_changed_by_user_id = ${s.statusChangedByUserId}::uuid
         WHERE id = ${s.id}::uuid`;
    } catch (e) {
      if (isLastAdminRefusal(e)) return 'last_admin';
      throw e;
    }
    return 'ok';
  }

  /**
   * Through SECURITY DEFINER functions: this role has no privilege on the authentication tables
   * (ADR-036). Each is bound to the transaction's tenant and refuses anyone but Prudent staff.
   */
  async revokeSessions(userId: string, tx: Tx): Promise<number> {
    const [row] = await tx.$queryRaw<{ ended: number }[]>`
      SELECT prudent_revoke_user_sessions(${userId}::uuid) AS ended`;
    return row?.ended ?? 0;
  }

  async revokeOrganizationSessions(organizationId: string, tx: Tx): Promise<number> {
    const [row] = await tx.$queryRaw<{ ended: number }[]>`
      SELECT prudent_revoke_organization_sessions(${organizationId}::uuid) AS ended`;
    return row?.ended ?? 0;
  }
}

/**
 * Whether `error` is the database refusing to remove the last administrator. A trigger's RAISE
 * reaches us as P2010 with PostgreSQL's code and message in `meta.driverAdapterError.cause`; the
 * constraint it names is NOT carried, so the message is what identifies it (shape captured from a
 * real refusal).
 */
export function isLastAdminRefusal(error: unknown): boolean {
  const cause = (
    error as {
      meta?: { driverAdapterError?: { cause?: { originalCode?: string; originalMessage?: string } } };
    }
  )?.meta?.driverAdapterError?.cause;
  return (
    cause?.originalCode === '23514' &&
    (cause.originalMessage ?? '').startsWith('the last active Prudent administrator')
  );
}
