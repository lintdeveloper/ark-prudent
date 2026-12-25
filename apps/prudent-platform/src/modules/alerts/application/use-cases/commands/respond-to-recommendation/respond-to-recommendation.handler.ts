import { Inject, Injectable } from '@nestjs/common';
import type { Recommendation as RecommendationView } from '@ark-prudent/contracts';
import type { IUseCase } from '../../../../../../application/ports/use-case.interface';
import { AuditTrailService } from '../../../../../audit/application/audit-trail.service';
import { MembershipService } from '../../../../../organizations/application/membership.service';
import { requireInvestee } from '../../../../../organizations/domain/membership';
import { type IRecommendationRepository, RECOMMENDATION_REPOSITORY } from '../../../../domain/repositories';
import { RecommendationId } from '../../../../domain/value-objects';
import { recommendationNotFound, recommendationView } from '../../../alert-access';
import { canSeeTransaction } from '../../../../../transactions/infrastructure/persistence/visibility';
import { RespondToRecommendationCommand } from './respond-to-recommendation.command';

/** The investee responds once, while the recommendation is open. */
@Injectable()
export class RespondToRecommendationHandler implements IUseCase<
  RespondToRecommendationCommand,
  RecommendationView
> {
  constructor(
    private readonly membership: MembershipService,
    private readonly audit: AuditTrailService,
    @Inject(RECOMMENDATION_REPOSITORY) private readonly recommendations: IRecommendationRepository,
  ) {}

  execute({
    actor,
    recommendationId,
    response,
  }: RespondToRecommendationCommand): Promise<RecommendationView> {
    return this.membership.asMember(actor, async (tx, { member, scope }) => {
      requireInvestee(member);
      const r = await this.recommendations.findByIdForUpdate(
        RecommendationId.fromString(recommendationId),
        tx,
      );
      // An investee only reaches recommendations on its own transactions (RLS and this check).
      if (!r || !(await canSeeTransaction(tx, member, r.transactionId))) throw recommendationNotFound();
      r.respond(response, member.userId, new Date());
      await this.recommendations.saveInTransaction(r, tx);
      await this.audit.recordEvents(tx, scope, r);
      return recommendationView(tx, member, recommendationId);
    });
  }
}
