import type { ActorContext } from '@ark-prudent/auth';

export class WithdrawRecommendationCommand {
  constructor(
    public readonly actor: ActorContext,
    public readonly recommendationId: string,
    public readonly reason: string,
  ) {}
}
