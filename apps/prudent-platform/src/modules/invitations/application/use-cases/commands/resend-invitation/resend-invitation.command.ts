import type { ActorContext } from '@ark-prudent/auth';

export class ResendInvitationCommand {
  constructor(
    public readonly actor: ActorContext,
    public readonly invitationId: string,
  ) {}
}
