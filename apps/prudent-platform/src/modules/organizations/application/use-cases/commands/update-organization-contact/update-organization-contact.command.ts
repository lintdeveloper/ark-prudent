import type { ActorContext } from '@ark-prudent/auth';
import type { UpdateOrganizationContactRequest } from '@ark-prudent/contracts';

export class UpdateOrganizationContactCommand {
  constructor(
    public readonly actor: ActorContext,
    public readonly organizationId: string,
    public readonly contact: UpdateOrganizationContactRequest,
  ) {}
}
