import type { ActorContext } from '@ark-prudent/auth';

export class ListObservationsQuery {
  constructor(
    public readonly actor: ActorContext,
    public readonly code: string,
    public readonly range: { from?: string; to?: string },
  ) {}
}
