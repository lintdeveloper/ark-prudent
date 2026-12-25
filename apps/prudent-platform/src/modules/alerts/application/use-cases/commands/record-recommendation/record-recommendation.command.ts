import type { ActorContext } from '@ark-prudent/auth';
import type { CreateRecommendationRequest } from '@ark-prudent/contracts';

export class RecordRecommendationCommand {
  constructor(
    public readonly actor: ActorContext,
    public readonly transactionId: string,
    public readonly input: CreateRecommendationRequest,
  ) {}
}
