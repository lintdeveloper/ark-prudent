import type { ActorContext } from '@ark-prudent/auth';

export class RevokeInvitationCommand {
  constructor(
    public readonly actor: ActorContext,
    public readonly invitationId: string,
  ) {}
}
