import type { ActorContext } from '@ark-prudent/auth';

export class GetOrganizationQuery {
  constructor(
    public readonly actor: ActorContext,
    public readonly organizationId: string,
  ) {}
}
