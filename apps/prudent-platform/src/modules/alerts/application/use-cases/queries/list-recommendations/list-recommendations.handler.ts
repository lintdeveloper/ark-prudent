import type { Page } from '../../../../../../infrastructure/response-envelope';
import { Injectable } from '@nestjs/common';
import type { Recommendation as RecommendationView } from '@ark-prudent/contracts';
import type { IUseCase } from '../../../../../../application/ports/use-case.interface';
import { MembershipService } from '../../../../../organizations/application/membership.service';
import { readRecommendationPage } from '../../../../infrastructure/persistence/alert-read';
import { requireVisibleTransaction } from '../../../../../transactions/infrastructure/persistence/visibility';
import { ListRecommendationsQuery } from './list-recommendations.query';

/** Recommendations on one visible transaction, with `overdue` computed. */
@Injectable()
export class ListRecommendationsHandler implements IUseCase<
  ListRecommendationsQuery,
  Page<RecommendationView>
> {
  constructor(private readonly membership: MembershipService) {}

  execute({ actor, transactionId, page }: ListRecommendationsQuery): Promise<Page<RecommendationView>> {
    return this.membership.asMember(actor, async (tx, { member }) => {
      await requireVisibleTransaction(tx, member, transactionId);
      return readRecommendationPage(tx, member, { transactionId }, page);
    });
  }
}
