import { DomainEvent } from '../../../../domain/base/domain-event.base';
import type { MembershipId } from '../value-objects/membership-id';

type Base = { membershipId: string; userId: string; organizationId: string; role: string };
type Change = Base & { reason: string; byUserId: string };

export class MembershipSuspended extends DomainEvent<MembershipId, Change> {
  getEventName(): string {
    return 'membership.suspended';
  }
}
export class MembershipReactivated extends DomainEvent<MembershipId, Change> {
  getEventName(): string {
    return 'membership.reactivated';
  }
}
export class MembershipEnded extends DomainEvent<MembershipId, Change> {
  getEventName(): string {
    return 'membership.ended';
  }
}
export class MembershipRoleChanged extends DomainEvent<MembershipId, Change & { from: string; to: string }> {
  getEventName(): string {
    return 'membership.role_changed';
  }
}
