import type { ActorContext } from '@ark-prudent/auth';

export class ListRecommendationsQuery {
  constructor(
    public readonly actor: ActorContext,
    public readonly transactionId: string,
  ) {}
}
