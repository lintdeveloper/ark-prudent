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
import { DATABASE } from '../../../infrastructure/database.module';
import { ApiException } from '../../../infrastructure/api-exception';
import { type Member, type MembershipRow, evaluateMembership } from '../domain/membership';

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
      const member = await this.lookup(tx, actor);
      const scope = organizationScope(tenant, member.organization.id);
      await setOrganizationContext(tx, scope);
      return fn(tx, { member, scope });
    });
  }

  /** The caller's membership on its own (the route guard's role check), or a 403 with the reason. */
  resolve(actor: ActorContext): Promise<Member> {
    return withTenantTx(this.db, tenantScope(actor.tenantId), (tx) => this.lookup(tx, actor));
  }

  private async lookup(tx: Tx, actor: ActorContext): Promise<Member> {
    const rows = await tx.$queryRaw<MembershipRow[]>`
        SELECT u.id::text AS "userId", u.display_name AS "displayName", u.status AS "userStatus",
               m.id::text AS "membershipId", m.status AS "membershipStatus", m.role,
               m.effective_from AS "effectiveFrom", m.effective_to AS "effectiveTo",
               o.id::text AS "organizationId", o.type AS "organizationType", o.name AS "organizationName",
               o.status AS "organizationStatus", o.created_at AS "organizationCreatedAt"
          FROM users u
          LEFT JOIN organization_memberships m ON m.user_id = u.id
          LEFT JOIN organizations o ON o.id = m.organization_id
         WHERE u.external_id = ${actor.externalId}`;
    const verdict = evaluateMembership(actor.externalId, rows[0], new Date());
    if (!verdict.ok) throw new ApiException(verdict.code);
    return verdict.member;
  }
}
