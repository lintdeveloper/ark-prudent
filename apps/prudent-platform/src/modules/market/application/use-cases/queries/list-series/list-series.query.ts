import type { ActorContext } from '@ark-prudent/auth';

export class ListSeriesQuery {
  constructor(public readonly actor: ActorContext) {}
}
