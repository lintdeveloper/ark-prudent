import type { ActorContext } from '@ark-prudent/auth';

export class GetBookExposureQuery {
  constructor(public readonly actor: ActorContext) {}
}
