import type { Role } from '@ark-prudent/auth';
import type { InvitationStatus, OrganizationKind } from '@ark-prudent/contracts';
import { ApiException } from '../../../infrastructure/api-exception';

export const INVITATION_TTL_HOURS = 72;
const TTL_MS = INVITATION_TTL_HOURS * 60 * 60 * 1000;

/** Which role an organization of each kind may hold: the same rule the database CHECK enforces. */
const ROLES_BY_KIND: Record<OrganizationKind, readonly Role[]> = {
  PRUDENT: ['prudent_admin', 'prudent_analyst', 'prudent_verifier'],
  INVESTOR: ['investor'],
  INVESTEE: ['investee'],
};

/** What is stored. `expired` is never stored: it is a pending invitation whose time has passed. */
export type StoredStatus = Exclude<InvitationStatus, 'expired'>;

export type InvitationState = {
  id: string;
  tenantId: string;
  email: string;
  displayName: string;
  organizationId: string;
  organizationKind: OrganizationKind;
  role: Role;
  tokenHash: string;
  status: StoredStatus;
  expiresAt: Date;
  invitedByUserId: string;
  acceptedUserId: string | null;
  acceptedAt: Date | null;
  revokedByUserId: string | null;
  revokedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
};

/**
 * Invitation aggregate: an offer of a membership, redeemable once, by whoever holds the link.
 *
 * Its rules live here rather than in the service:
 * - a role must fit the organization's kind;
 * - only a PENDING invitation can be resent or revoked; resending an expired one revives it with a
 *   new link and a new 72 hours, and the old link stops working, because only one hash is stored;
 * - acceptance is NOT a method here. It must create a user and a membership and consume the
 *   invitation in one locked step, so it is a database function (`prudent_accept_invitation`), and
 *   this aggregate only describes the result.
 *
 * The database repeats the important rules as CHECKs and a partial unique index, so a bug here is
 * refused there rather than stored.
 */
export class Invitation {
  private constructor(private state: InvitationState) {}

  static issue(input: {
    id: string;
    tenantId: string;
    email: string;
    displayName: string;
    organization: { id: string; kind: OrganizationKind };
    role: Role;
    tokenHash: string;
    invitedByUserId: string;
    now: Date;
  }): Invitation {
    if (!ROLES_BY_KIND[input.organization.kind].includes(input.role))
      throw new ApiException('role_mismatch_kind', {
        message: `The role ${input.role} cannot be given in ${input.organization.kind.toLowerCase()} organizations.`,
        fields: [
          { field: 'role', code: 'invalid_value', message: 'This role does not fit the organization.' },
        ],
      });
    return new Invitation({
      id: input.id,
      tenantId: input.tenantId,
      email: input.email.trim().toLowerCase(),
      displayName: input.displayName.trim(),
      organizationId: input.organization.id,
      organizationKind: input.organization.kind,
      role: input.role,
      tokenHash: input.tokenHash,
      status: 'pending',
      expiresAt: new Date(input.now.getTime() + TTL_MS),
      invitedByUserId: input.invitedByUserId,
      acceptedUserId: null,
      acceptedAt: null,
      revokedByUserId: null,
      revokedAt: null,
      createdAt: input.now,
      updatedAt: input.now,
    });
  }

  static restore(state: InvitationState): Invitation {
    return new Invitation({ ...state });
  }

  /** A new link and a new expiry. The previous link stops working at once. */
  resend(newTokenHash: string, now: Date): void {
    this.requirePending('resent');
    this.state = {
      ...this.state,
      tokenHash: newTokenHash,
      expiresAt: new Date(now.getTime() + TTL_MS),
      updatedAt: now,
    };
  }

  revoke(byUserId: string, now: Date): void {
    this.requirePending('revoked');
    this.state = {
      ...this.state,
      status: 'revoked',
      revokedByUserId: byUserId,
      revokedAt: now,
      updatedAt: now,
    };
  }

  statusAt(now: Date): InvitationStatus {
    return this.state.status === 'pending' && this.state.expiresAt <= now ? 'expired' : this.state.status;
  }

  get id() {
    return this.state.id;
  }

  snapshot(): Readonly<InvitationState> {
    return { ...this.state };
  }

  private requirePending(action: string): void {
    if (this.state.status !== 'pending')
      throw new ApiException('invitation_not_pending', {
        message: `This invitation was ${this.state.status}, so it cannot be ${action}.`,
        meta: { status: this.state.status },
      });
  }
}
