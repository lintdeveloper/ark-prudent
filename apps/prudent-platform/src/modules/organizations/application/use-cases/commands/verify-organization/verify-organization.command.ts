import type { ActorContext } from '@ark-prudent/auth';

export class VerifyOrganizationCommand {
  constructor(
    public readonly actor: ActorContext,
    public readonly organizationId: string,
    public readonly reference: string,
  ) {}
}
