import type { PageRequest } from '../../../../../../infrastructure/keyset';
import type { ActorContext } from '@ark-prudent/auth';
import type { RecommendationListQuery } from '@ark-prudent/contracts';

export class ListBookRecommendationsQuery {
  constructor(
    public readonly actor: ActorContext,
    public readonly filter: RecommendationListQuery,
    public readonly page: PageRequest,
  ) {}
}
