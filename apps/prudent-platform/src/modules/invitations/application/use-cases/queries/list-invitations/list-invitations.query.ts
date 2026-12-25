import type { ActorContext } from '@ark-prudent/auth';
import type { InvitationStatus } from '@ark-prudent/contracts';

export class ListInvitationsQuery {
  constructor(
    public readonly actor: ActorContext,
    public readonly status?: InvitationStatus,
  ) {}
}
