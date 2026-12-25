import type { ActorContext } from '@ark-prudent/auth';

export class ListMembershipsQuery {
  constructor(
    public readonly actor: ActorContext,
    public readonly organizationId: string,
  ) {}
}
