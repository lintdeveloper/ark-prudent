import { DomainEvent } from '../../../../domain/base/domain-event.base';
import type { InvitationId } from '../value-objects';

/** An invitation was issued. Recorded as `invitation.created`. */
export class InvitationIssued extends DomainEvent<
  InvitationId,
  { invitationId: string; organizationId: string; role: string; invitedByUserId: string }
> {
  getEventName(): string {
    return 'invitation.created';
  }
}

/** A pending (or expired) invitation was given a new link and a new expiry. */
export class InvitationResent extends DomainEvent<
  InvitationId,
  { invitationId: string; resentByUserId: string }
> {
  getEventName(): string {
    return 'invitation.resent';
  }
}

/** A pending invitation was withdrawn; its link stops working. */
export class InvitationRevoked extends DomainEvent<
  InvitationId,
  { invitationId: string; revokedByUserId: string }
> {
  getEventName(): string {
    return 'invitation.revoked';
  }
}
