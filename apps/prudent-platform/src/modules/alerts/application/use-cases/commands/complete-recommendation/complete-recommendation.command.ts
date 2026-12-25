import type { ActorContext } from '@ark-prudent/auth';

export class CompleteRecommendationCommand {
  constructor(
    public readonly actor: ActorContext,
    public readonly recommendationId: string,
    public readonly note: string,
  ) {}
}
