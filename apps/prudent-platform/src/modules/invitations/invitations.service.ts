import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { type ActorContext, generateOpaqueToken, hashOpaqueToken, hashPassword } from '@ark-prudent/auth';
import {
  type CreateInvitationRequest,
  EMAIL_EVENT_TYPES,
  type EmailRequestedPayload,
  type Invitation as InvitationView,
  type InvitationPreview,
  type InvitationStatus,
  type OrganizationType,
  type Session,
} from '@ark-prudent/contracts';
import {
  type DatabaseClient,
  Prisma,
  type TenantScope,
  type Tx,
  enqueueOutboxEvent,
  tenantScope,
  withTenantTx,
} from '@ark-prudent/database';
import { PLATFORM_CONFIG, type PlatformConfig } from '../../config/config';
import { ApiException } from '../../infrastructure/api-exception';
import { DATABASE } from '../../infrastructure/database.module';
import { AuditTrailService } from '../audit/audit-trail.service';
import { type CallerInfo, SessionIssuer } from '../identity/application/session-issuer.service';
import { portalUrlFor } from '../identity/infrastructure/portal-urls';
import { RATE_LIMITS, RateLimiterService } from '../identity/infrastructure/rate-limiter.service';
import type { Member } from '../organizations/domain/membership';
import { MembershipService } from '../organizations/application/membership.service';
import { Invitation } from './domain/model';
import { type IInvitationRepository, INVITATION_REPOSITORY } from './domain/repositories';
import { InvitationId } from './domain/value-objects';

const unavailable = () => new ApiException('invitation_unavailable');
const pendingAlready = () =>
  new ApiException('invitation_pending', {
    message: 'This person already has a pending invitation. Resend it instead.',
  });

/**
 * Invitations: the only way a person gets an account (ADR-013 §7, ADR-018 W1–W3). Prudent admins
 * invite; the invitee sets a password from the emailed link and is signed in.
 */
@Injectable()
export class InvitationsService {
  constructor(
    @Inject(DATABASE) private readonly db: DatabaseClient,
    @Inject(PLATFORM_CONFIG) private readonly config: PlatformConfig,
    private readonly memberships: MembershipService,
    @Inject(INVITATION_REPOSITORY) private readonly repository: IInvitationRepository,
    private readonly audit: AuditTrailService,
    private readonly limiter: RateLimiterService,
    private readonly sessions: SessionIssuer,
  ) {}

  create(actor: ActorContext, input: CreateInvitationRequest): Promise<InvitationView> {
    return this.memberships.asMember(actor, async (tx, { member, scope }) => {
      const [org] = await tx.$queryRaw<
        { id: string; type: OrganizationType; name: string; status: string }[]
      >`
        SELECT id::text, type, name, status FROM organizations WHERE id = ${input.organizationId}::uuid`;
      if (!org) throw new ApiException('not_found', { message: 'Organization not found.' });
      if (org.status !== 'active')
        throw new ApiException('invalid_party', { message: 'That organization is suspended.' });
      await this.refuseExistingPerson(tx, input.email);

      const token = generateOpaqueToken();
      const invitation = Invitation.issue({
        tenantId: actor.tenantId,
        email: input.email,
        displayName: input.displayName,
        organization: org,
        role: input.role,
        tokenHash: hashOpaqueToken(token),
        invitedByUserId: member.userId,
        now: new Date(),
      });
      if (!(await this.repository.createInTransaction(invitation, tx))) throw pendingAlready();
      await this.recordEvents(tx, scope, invitation);
      await this.queueEmail(tx, invitation, token, org.name, member);
      return this.view(tx, invitation.id.value);
    });
  }

  list(actor: ActorContext, status?: InvitationStatus): Promise<InvitationView[]> {
    return this.memberships.asMember(actor, (tx) => this.read(tx, { status }));
  }

  resend(actor: ActorContext, id: string): Promise<InvitationView> {
    return this.memberships.asMember(actor, async (tx, { member, scope }) => {
      const invitation = await this.repository.findByIdForUpdate(InvitationId.fromString(id), tx);
      if (!invitation) throw new ApiException('not_found', { message: 'Invitation not found.' });
      const token = generateOpaqueToken();
      invitation.resend(hashOpaqueToken(token), member.userId, new Date());
      await this.repository.saveInTransaction(invitation, tx);
      await this.recordEvents(tx, scope, invitation);
      const [org] = await tx.$queryRaw<{ name: string }[]>`
        SELECT name FROM organizations WHERE id = ${invitation.toSnapshot().organizationId}::uuid`;
      await this.queueEmail(tx, invitation, token, org?.name ?? '', member);
      return this.view(tx, id);
    });
  }

  revoke(actor: ActorContext, id: string): Promise<InvitationView> {
    return this.memberships.asMember(actor, async (tx, { member, scope }) => {
      const invitation = await this.repository.findByIdForUpdate(InvitationId.fromString(id), tx);
      if (!invitation) throw new ApiException('not_found', { message: 'Invitation not found.' });
      invitation.revoke(member.userId, new Date());
      await this.repository.saveInTransaction(invitation, tx);
      await this.recordEvents(tx, scope, invitation);
      return this.view(tx, id);
    });
  }

  /** What the set-password page shows. Every unusable link gets the same 410. */
  async preview(token: string, caller: CallerInfo): Promise<InvitationPreview> {
    await this.limiter.hit(`invitation:ip:${caller.ip}`, this.ipLimit());
    const [row] = await this.db.$queryRaw<
      {
        email: string;
        display_name: string;
        organization_name: string;
        organization_type: OrganizationType;
        role: string;
        expires_at: Date;
      }[]
    >`SELECT * FROM prudent_invitation_preview(${hashOpaqueToken(token)})`;
    if (!row) throw unavailable();
    return {
      email: row.email,
      displayName: row.display_name,
      organization: { name: row.organization_name, type: row.organization_type },
      role: row.role,
      expiresAt: row.expires_at.toISOString(),
    };
  }

  /**
   * Accept: create the login, the user and the membership and consume the invitation in ONE database
   * transaction, then sign in. Better Auth's tables are in our database, so the login is written in
   * the same transaction rather than through its adapter: two people racing the same link cannot both
   * succeed, and a failure leaves neither a login without a membership nor a used invitation.
   */
  async accept(token: string, password: string, caller: CallerInfo): Promise<Session> {
    await this.limiter.hit(`invitation:ip:${caller.ip}`, this.ipLimit());
    const tokenHash = hashOpaqueToken(token);
    const [found] = await this.db.$queryRaw<{ tenant_id: string; email: string; display_name: string }[]>`
      SELECT tenant_id::text, email, display_name FROM prudent_invitation_preview(${tokenHash})`;
    if (!found) throw unavailable();
    const passwordHash = await hashPassword(password);
    const authUserId = randomUUID();

    await withTenantTx(this.db, tenantScope(found.tenant_id), async (tx) => {
      // The function locks the invitation FIRST: a second, simultaneous accept waits on that lock
      // and then finds it used (410), instead of racing ahead to another check.
      const [accepted] = await tx.$queryRaw<
        { invitation_id: string; user_id: string; membership_id: string }[]
      >`
        SELECT invitation_id::text, user_id::text, membership_id::text
          FROM prudent_accept_invitation(${tokenHash}, ${authUserId}::uuid, ${found.email})`;
      if (!accepted) throw unavailable();
      // One login per email, across every tenant. If one exists (or is being created right now by a
      // parallel accept elsewhere), the unique key decides and everything above rolls back. The answer
      // goes to whoever holds this link, i.e. the owner of the email, so it reveals nothing to them.
      const created = await tx.$queryRaw<unknown[]>`
        INSERT INTO auth_user (id, tenant_id, name, email, email_verified)
        VALUES (${authUserId}::uuid, ${found.tenant_id}::uuid, ${found.display_name}, ${found.email}, true)
        ON CONFLICT (email) DO NOTHING
        RETURNING id`;
      if (created.length === 0)
        throw new ApiException('already_member', {
          message: 'This email already has an account. Sign in instead, or ask Prudent for help.',
        });
      await tx.$executeRaw`
        INSERT INTO auth_account (id, user_id, account_id, provider_id, password)
        VALUES (${randomUUID()}::uuid, ${authUserId}::uuid, ${authUserId}, 'credential', ${passwordHash})`;
      await this.audit.record(tx, tenantScope(found.tenant_id), 'invitation.accepted', {
        invitationId: accepted.invitation_id,
        userId: accepted.user_id,
        membershipId: accepted.membership_id,
      });
    });
    return this.sessions.openSession(found.email, password, caller);
  }

  private ipLimit() {
    return {
      limit: this.config.AUTH_RATE_LIMIT_PER_IP,
      windowSeconds: RATE_LIMITS.publicPerIp.windowSeconds,
    };
  }

  /**
   * Someone already in THIS workspace is not re-invited. Only this tenant is consulted: a login in
   * another tenant must not be revealed to this tenant's administrators. Such an invitation is created
   * and sent; its owner, who holds the link, is told at acceptance that the email already has an
   * account (`accept`).
   */
  private async refuseExistingPerson(tx: Tx, email: string): Promise<void> {
    const rows = await tx.$queryRaw<{ pending: boolean }[]>`
      SELECT false AS pending FROM auth_user WHERE email = ${email} AND tenant_id = prudent_current_tenant()
      UNION ALL SELECT false FROM users WHERE email = ${email}
      UNION ALL SELECT true FROM invitations WHERE email = ${email} AND status = 'pending'`;
    if (rows.some((r) => !r.pending)) throw new ApiException('already_member');
    if (rows.length > 0) throw pendingAlready();
  }

  /** The aggregate's events are the audit entries, written in the same database transaction. */
  private async recordEvents(tx: Tx, scope: TenantScope, invitation: Invitation): Promise<void> {
    for (const event of invitation.pullDomainEvents())
      await this.audit.record(tx, scope, event.getEventName(), event.payload as Record<string, unknown>);
  }

  private async queueEmail(
    tx: Tx,
    invitation: Invitation,
    token: string,
    organizationName: string,
    by: Member,
  ) {
    const s = invitation.toSnapshot();
    const payload: EmailRequestedPayload = {
      to: s.email,
      displayName: s.displayName,
      link: `${portalUrlFor(this.config, s.organizationType)}/invite?token=${encodeURIComponent(token)}`,
      organizationName,
      invitedBy: by.displayName,
      expiresAt: s.expiresAt.toISOString(),
    };
    await enqueueOutboxEvent(tx, {
      id: randomUUID(),
      type: EMAIL_EVENT_TYPES.invitation,
      schemaVersion: 1,
      tenantId: s.tenantId,
      occurredAt: new Date().toISOString(),
      correlationId: randomUUID(),
      actor: { kind: 'user', id: by.userId },
      payload,
    });
  }

  private async view(tx: Tx, id: string): Promise<InvitationView> {
    const [v] = await this.read(tx, { id });
    if (!v) throw new Error(`invitation ${id} vanished inside its own transaction`);
    return v;
  }

  private async read(tx: Tx, filter: { id?: string; status?: InvitationStatus }): Promise<InvitationView[]> {
    const byId = filter.id ? Prisma.sql`AND i.id = ${filter.id}::uuid` : Prisma.empty;
    const byStatus =
      filter.status === 'expired'
        ? Prisma.sql`AND i.status = 'pending' AND i.expires_at <= now()`
        : filter.status === 'pending'
          ? Prisma.sql`AND i.status = 'pending' AND i.expires_at > now()`
          : filter.status
            ? Prisma.sql`AND i.status = ${filter.status}`
            : Prisma.empty;
    const rows = await tx.$queryRaw<
      {
        id: string;
        email: string;
        display_name: string;
        org_id: string;
        org_name: string;
        org_type: OrganizationType;
        role: string;
        status: InvitationStatus;
        expires_at: Date;
        inviter_id: string;
        inviter_name: string;
        accepted_at: Date | null;
        revoked_at: Date | null;
        created_at: Date;
        updated_at: Date;
      }[]
    >`
      SELECT i.id::text, i.email, i.display_name, o.id::text AS org_id, o.name AS org_name, o.type AS org_type,
             i.role, CASE WHEN i.status = 'pending' AND i.expires_at <= now() THEN 'expired' ELSE i.status END AS status,
             i.expires_at, u.id::text AS inviter_id, u.display_name AS inviter_name,
             i.accepted_at, i.revoked_at, i.created_at, i.updated_at
        FROM invitations i
        JOIN organizations o ON o.id = i.organization_id
        JOIN users u ON u.id = i.invited_by_user_id
       WHERE TRUE ${byId} ${byStatus}
       ORDER BY i.created_at DESC, i.id DESC`;
    return rows.map((r) => ({
      id: r.id,
      email: r.email,
      displayName: r.display_name,
      organization: { id: r.org_id, name: r.org_name, type: r.org_type },
      role: r.role,
      status: r.status,
      expiresAt: r.expires_at.toISOString(),
      invitedBy: { id: r.inviter_id, displayName: r.inviter_name },
      acceptedAt: r.accepted_at?.toISOString() ?? null,
      revokedAt: r.revoked_at?.toISOString() ?? null,
      createdAt: r.created_at.toISOString(),
      updatedAt: r.updated_at.toISOString(),
    }));
  }
}
