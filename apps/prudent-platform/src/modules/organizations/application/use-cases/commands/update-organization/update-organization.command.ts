import type { ActorContext } from '@ark-prudent/auth';
import type { UpdateOrganizationRequest } from '@ark-prudent/contracts';

export class UpdateOrganizationCommand {
  constructor(
    public readonly actor: ActorContext,
    public readonly organizationId: string,
    public readonly input: UpdateOrganizationRequest,
  ) {}
}
