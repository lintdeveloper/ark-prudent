import type { ActorContext } from '@ark-prudent/auth';

export class GetPortfolioExposureQuery {
  constructor(public readonly actor: ActorContext) {}
}
