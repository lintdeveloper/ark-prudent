import type { ActorContext } from '@ark-prudent/auth';

export class ReactivateOrganizationCommand {
  constructor(
    public readonly actor: ActorContext,
    public readonly organizationId: string,
    public readonly reason: string,
  ) {}
}
