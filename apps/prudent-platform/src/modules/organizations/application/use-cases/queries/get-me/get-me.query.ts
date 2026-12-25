import type { ActorContext } from '@ark-prudent/auth';

export class GetMeQuery {
  constructor(public readonly actor: ActorContext) {}
}
