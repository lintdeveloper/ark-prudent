import type { Role } from '@ark-prudent/auth';
import type { OrganizationType } from '@ark-prudent/contracts';
import { AggregateRoot } from '../../../../domain/base/aggregate-root.base';
import { ApiException } from '../../../../infrastructure/api-exception';
import {
  MembershipEnded,
  MembershipReactivated,
  MembershipRoleChanged,
  MembershipSuspended,
} from '../events/membership.events';
import { MembershipId } from '../value-objects/membership-id';

export type MembershipStatus = 'active' | 'suspended' | 'ended';

/** The roles each kind of organization's people may hold (the database's CHECK agrees). */
export const ROLES_BY_TYPE: Record<OrganizationType, readonly Role[]> = {
  prudent: ['prudent_admin', 'prudent_analyst', 'prudent_verifier'],
  investor: ['investor'],
  investee: ['investee'],
};

export type MembershipSnapshot = {
  id: string;
  userId: string;
  organizationId: string;
  organizationType: OrganizationType;
  role: Role;
  status: MembershipStatus;
  statusReason: string | null;
  statusChangedByUserId: string | null;
};

/**
 * A person's place in an organization (ADR-023, ADR-032). Prudent's administrators suspend,
 * reactivate and end it, and change its role. Access follows on the person's next request, as every
 * request re-reads the membership; their sessions are also revoked when access is lost.
 */
export class OrganizationMembership extends AggregateRoot<MembershipId> {
  private constructor(
    id: MembershipId,
    private readonly userId: string,
    private readonly organizationId: string,
    private readonly organizationType: OrganizationType,
    private role: Role,
    private status: MembershipStatus,
    private statusReason: string | null,
    private statusChangedByUserId: string | null,
  ) {
    super(id);
  }

  static fromPersistence(s: MembershipSnapshot): OrganizationMembership {
    return new OrganizationMembership(
      MembershipId.fromPersistence(s.id),
      s.userId,
      s.organizationId,
      s.organizationType,
      s.role,
      s.status,
      s.statusReason,
      s.statusChangedByUserId,
    );
  }

  get personId(): string {
    return this.userId;
  }

  /** Whether the person keeps access after this change. */
  get grantsAccess(): boolean {
    return this.status === 'active';
  }

  suspend(reason: string, byUserId: string): void {
    this.changeStatus('suspended', reason, byUserId);
    this.addDomainEvent(new MembershipSuspended(this.id, { ...this.base(), reason, byUserId }));
  }

  reactivate(reason: string, byUserId: string): void {
    this.requireOpen();
    if (this.status !== 'suspended')
      throw new ApiException('membership_status_unchanged', {
        message: `This membership is ${this.status}, not suspended.`,
      });
    this.changeStatus('active', reason, byUserId);
    this.addDomainEvent(new MembershipReactivated(this.id, { ...this.base(), reason, byUserId }));
  }

  end(reason: string, byUserId: string): void {
    this.changeStatus('ended', reason, byUserId);
    this.addDomainEvent(new MembershipEnded(this.id, { ...this.base(), reason, byUserId }));
  }

  changeRole(role: Role, reason: string, byUserId: string): void {
    this.requireOpen();
    this.requireNotSelf(byUserId);
    if (!ROLES_BY_TYPE[this.organizationType].includes(role))
      throw new ApiException('validation_failed', {
        message: `A ${this.organizationType} organization's people cannot hold the ${role} role.`,
        fields: [
          {
            field: 'role',
            code: 'invalid_value',
            message: `One of ${ROLES_BY_TYPE[this.organizationType].join(', ')}.`,
          },
        ],
      });
    if (role === this.role)
      throw new ApiException('membership_status_unchanged', {
        message: `This person already holds ${role}.`,
      });
    const from = this.role;
    this.role = role;
    this.addDomainEvent(
      new MembershipRoleChanged(this.id, { ...this.base(), from, to: role, reason, byUserId }),
    );
  }

  toSnapshot(): MembershipSnapshot {
    return {
      id: this.id.value,
      userId: this.userId,
      organizationId: this.organizationId,
      organizationType: this.organizationType,
      role: this.role,
      status: this.status,
      statusReason: this.statusReason,
      statusChangedByUserId: this.statusChangedByUserId,
    };
  }

  private changeStatus(to: MembershipStatus, reason: string, byUserId: string): void {
    this.requireOpen();
    this.requireNotSelf(byUserId);
    if (this.status === to)
      throw new ApiException('membership_status_unchanged', { message: `This membership is already ${to}.` });
    this.status = to;
    this.statusReason = reason;
    this.statusChangedByUserId = byUserId;
  }

  private requireOpen(): void {
    if (this.status === 'ended')
      throw new ApiException('membership_ended', {
        message: 'This membership has ended and cannot change. Invite the person again instead.',
      });
  }

  /** Nobody removes or re-roles themselves: another administrator does it, so it is a second person's decision. */
  private requireNotSelf(byUserId: string): void {
    if (byUserId === this.userId)
      throw new ApiException('membership_self_change', {
        message: 'You cannot change your own membership. Ask another administrator.',
      });
  }

  private base() {
    return {
      membershipId: this.id.value,
      userId: this.userId,
      organizationId: this.organizationId,
      role: this.role,
    };
  }
}
