import type { ActorContext } from '@ark-prudent/auth';

export class GetMarketExposureQuery {
  constructor(public readonly actor: ActorContext) {}
}
