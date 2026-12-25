import type { ActorContext } from '@ark-prudent/auth';

export class RespondToRecommendationCommand {
  constructor(
    public readonly actor: ActorContext,
    public readonly recommendationId: string,
    public readonly response: string,
  ) {}
}
