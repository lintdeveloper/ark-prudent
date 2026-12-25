import type { ActorContext } from '@ark-prudent/auth';
import type { CreateInvitationRequest } from '@ark-prudent/contracts';

export class InvitePersonCommand {
  constructor(
    public readonly actor: ActorContext,
    public readonly input: CreateInvitationRequest,
  ) {}
}
