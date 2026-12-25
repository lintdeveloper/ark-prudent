import { Injectable } from '@nestjs/common';
import type { Recommendation as RecommendationView } from '@ark-prudent/contracts';
import type { IUseCase } from '../../../../../../application/ports/use-case.interface';
import { MembershipService } from '../../../../../organizations/application/membership.service';
import { readRecommendations } from '../../../../infrastructure/persistence/alert-read';
import { requireVisibleTransaction } from '../../../../../transactions/infrastructure/persistence/visibility';
import { ListRecommendationsQuery } from './list-recommendations.query';

/** Recommendations on one visible transaction, with `overdue` computed. */
@Injectable()
export class ListRecommendationsHandler implements IUseCase<ListRecommendationsQuery, RecommendationView[]> {
  constructor(private readonly membership: MembershipService) {}

  execute({ actor, transactionId }: ListRecommendationsQuery): Promise<RecommendationView[]> {
    return this.membership.asMember(actor, async (tx, { member }) => {
      await requireVisibleTransaction(tx, member, transactionId);
      return readRecommendations(tx, member, { transactionId });
    });
  }
}
