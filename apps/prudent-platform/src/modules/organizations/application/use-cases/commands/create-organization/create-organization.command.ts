import type { ActorContext } from '@ark-prudent/auth';
import type { CreateOrganizationRequest } from '@ark-prudent/contracts';

export class CreateOrganizationCommand {
  constructor(
    public readonly actor: ActorContext,
    public readonly input: CreateOrganizationRequest,
  ) {}
}
