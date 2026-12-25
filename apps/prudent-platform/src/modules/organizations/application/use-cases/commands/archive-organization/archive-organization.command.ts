import type { ActorContext } from '@ark-prudent/auth';

export class ArchiveOrganizationCommand {
  constructor(
    public readonly actor: ActorContext,
    public readonly organizationId: string,
    public readonly reason: string,
  ) {}
}
