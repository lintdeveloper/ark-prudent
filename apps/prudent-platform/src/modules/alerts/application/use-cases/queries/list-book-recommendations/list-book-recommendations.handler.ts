import type { Page } from '../../../../../../infrastructure/response-envelope';
import { Injectable } from '@nestjs/common';
import type { Recommendation } from '@ark-prudent/contracts';
import type { IUseCase } from '../../../../../../application/ports/use-case.interface';
import { MembershipService } from '../../../../../organizations/application/membership.service';
import { readRecommendationPage } from '../../../../infrastructure/persistence/alert-read';
import { ListBookRecommendationsQuery } from './list-book-recommendations.query';

/**
 * Recommendations across every transaction the caller can see (ADR-032): `?overdue=true` is what is
 * late, `?responsibleParty=investee&status=open` what an investee still owes.
 */
@Injectable()
export class ListBookRecommendationsHandler implements IUseCase<
  ListBookRecommendationsQuery,
  Page<Recommendation>
> {
  constructor(private readonly membership: MembershipService) {}

  execute({ actor, filter, page }: ListBookRecommendationsQuery): Promise<Page<Recommendation>> {
    return this.membership.asMember(actor, (tx, { member }) =>
      readRecommendationPage(tx, member, filter, page),
    );
  }
}
