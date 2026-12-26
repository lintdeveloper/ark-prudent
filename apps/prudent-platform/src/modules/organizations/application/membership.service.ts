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
import { idempotent } from '../../../application/idempotency';
import { DATABASE } from '../../../infrastructure/database.module';
import { ApiException } from '../../../infrastructure/api-exception';
import { type Member, type MembershipRow, evaluateMembership } from '../domain/membership';

export type MemberContext = { member: Member; scope: OrganizationScope };

type OrganizationFields =
  'organizationType' | 'organizationName' | 'organizationStatus' | 'organizationCreatedAt';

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
      // A request's Idempotency-Key is claimed here, in the transaction its effect commits in (ADR-009).
      return idempotent(tx, tenant, () => fn(tx, { member, scope }));
    });
  }

  /** Every tenant, for scheduled work that runs across them (ADR-032). Lists ids and nothing else. */
  async tenantIds(): Promise<string[]> {
    const rows = await this.db.$queryRaw<{ id: string }[]>`SELECT prudent_tenant_ids()::text AS id`;
    return rows.map((r) => r.id);
  }

  /**
   * Scheduled work with no person behind it (ADR-032): runs AS the tenant's active Prudent
   * organization, under the same RLS narrowing as a member of it. The member it hands over names no
   * user (`userId` is empty), so anything that records a person must not be called from here.
   * Returns null when the tenant has no active Prudent organization.
   */
  asPrudentOrganization<T>(
    tenantId: string,
    fn: (tx: Tx, ctx: MemberContext) => Promise<T>,
  ): Promise<T | null> {
    const tenant = tenantScope(tenantId);
    return withTenantTx(this.db, tenant, async (tx) => {
      const [org] = await tx.$queryRaw<{ id: string; name: string; createdAt: Date }[]>`
        SELECT id::text AS id, name, created_at AS "createdAt" FROM organizations
         WHERE type = 'prudent' AND status = 'active' ORDER BY created_at, id LIMIT 1`;
      if (!org) return null;
      const scope = organizationScope(tenant, org.id);
      await setOrganizationContext(tx, scope);
      const member: Member = {
        userId: '',
        externalId: 'system:alert-rules',
        displayName: 'Alert rules',
        role: 'prudent_analyst',
        organization: {
          id: org.id,
          type: 'prudent',
          name: org.name,
          status: 'active',
          createdAt: org.createdAt.toISOString(),
        },
      };
      return fn(tx, { member, scope });
    });
  }

  /** The caller's membership on its own (the route guard's role check), or a 403 with the reason. */
  resolve(actor: ActorContext): Promise<Member> {
    return withTenantTx(this.db, tenantScope(actor.tenantId), (tx) => this.lookup(tx, actor));
  }

  /**
   * Two reads, because organizations show nothing without an organization scope (S1/session-21):
   * first the person and their membership (visible to the tenant), then, with the transaction
   * narrowed to THAT membership's organization, the organization itself, which the record_read
   * policy admits as `id = prudent_current_org()`. The narrowing is the same one asMember applies
   * next, so it grants nothing the caller would not hold anyway; if the verdict is a refusal the
   * transaction ends with the exception.
   */
  private async lookup(tx: Tx, actor: ActorContext): Promise<Member> {
    const [person] = await tx.$queryRaw<Omit<MembershipRow, OrganizationFields>[]>`
        SELECT u.id::text AS "userId", u.display_name AS "displayName", u.status AS "userStatus",
               m.id::text AS "membershipId", m.status AS "membershipStatus", m.role,
               m.effective_from AS "effectiveFrom", m.effective_to AS "effectiveTo",
               m.organization_id::text AS "organizationId"
          FROM users u
          LEFT JOIN organization_memberships m ON m.user_id = u.id
         WHERE u.external_id = ${actor.externalId}`;
    let organization: Pick<MembershipRow, OrganizationFields> = {
      organizationType: null,
      organizationName: null,
      organizationStatus: null,
      organizationCreatedAt: null,
    };
    if (person?.organizationId) {
      await setOrganizationContext(tx, organizationScope(tenantScope(actor.tenantId), person.organizationId));
      const [org] = await tx.$queryRaw<Pick<MembershipRow, OrganizationFields>[]>`
          SELECT o.type AS "organizationType", o.name AS "organizationName",
                 o.status AS "organizationStatus", o.created_at AS "organizationCreatedAt"
            FROM organizations o WHERE o.id = ${person.organizationId}::uuid`;
      if (org) organization = org;
    }
    const row: MembershipRow | undefined = person ? { ...person, ...organization } : undefined;
    const verdict = evaluateMembership(actor.externalId, row, new Date());
    if (!verdict.ok) throw new ApiException(verdict.code);
    return verdict.member;
  }
}
