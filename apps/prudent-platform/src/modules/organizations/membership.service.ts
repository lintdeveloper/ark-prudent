import { Inject, Injectable } from '@nestjs/common';
import type { ActorContext } from '@ark-prudent/auth';
import {
  type DatabaseClient,
  type OrganizationScope,
  type Tx,
  organizationScope,
  setOrganizationContext,
  tenantScope,
  withTenantTx,
} from '@ark-prudent/database';
import { DATABASE } from '../../infrastructure/database.module';
import { ProblemException } from '../../infrastructure/problem-details.filter';
import { type Member, type MembershipRow, evaluateMembership } from './membership';

export type MemberContext = { member: Member; scope: OrganizationScope };

/**
 * Runs work AS the caller's organization: one database transaction that (1) sets the tenant from
 * the verified token, (2) resolves the membership from persisted records, (3) narrows the
 * transaction to that organization for the record-level RLS policies, then (4) runs `fn`.
 */
@Injectable()
export class MembershipService {
  constructor(@Inject(DATABASE) private readonly db: DatabaseClient) {}

  asMember<T>(actor: ActorContext, fn: (tx: Tx, ctx: MemberContext) => Promise<T>): Promise<T> {
    const tenant = tenantScope(actor.tenantId);
    return withTenantTx(this.db, tenant, async (tx) => {
      const rows = await tx.$queryRaw<MembershipRow[]>`
        SELECT u.id::text AS "userId", u.display_name AS "displayName", u.status AS "userStatus",
               m.id::text AS "membershipId", m.status AS "membershipStatus", m.role,
               m.effective_from AS "effectiveFrom", m.effective_to AS "effectiveTo",
               o.id::text AS "organizationId", o.kind AS "organizationKind", o.name AS "organizationName",
               o.status AS "organizationStatus"
          FROM users u
          LEFT JOIN organization_memberships m ON m.user_id = u.id
          LEFT JOIN organizations o ON o.id = m.organization_id
         WHERE u.external_id = ${actor.externalId}`;
      const verdict = evaluateMembership(actor.externalId, rows[0], actor.roles, new Date());
      if (!verdict.ok) throw new ProblemException(403, verdict.code, 'Not allowed to act', verdict.detail);
      const scope = organizationScope(tenant, verdict.member.organization.id);
      await setOrganizationContext(tx, scope);
      return fn(tx, { member: verdict.member, scope });
    });
  }
}
