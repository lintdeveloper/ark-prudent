import { Inject, Injectable } from '@nestjs/common';
import type { Recommendation as RecommendationView } from '@ark-prudent/contracts';
import type { IUseCase } from '../../../../../../application/ports/use-case.interface';
import { AuditTrailService } from '../../../../../audit/application/audit-trail.service';
import { MembershipService } from '../../../../../organizations/application/membership.service';
import { requirePrudentOperator } from '../../../../../organizations/domain/membership';
import { type IRecommendationRepository, RECOMMENDATION_REPOSITORY } from '../../../../domain/repositories';
import { RecommendationId } from '../../../../domain/value-objects';
import { recommendationNotFound, recommendationView } from '../../../alert-access';
import { canSeeTransaction } from '../../../../../transactions/infrastructure/persistence/visibility';
import { WithdrawRecommendationCommand } from './withdraw-recommendation.command';

/** Prudent closes a recommendation as withdrawn, with a reason. */
@Injectable()
export class WithdrawRecommendationHandler implements IUseCase<
  WithdrawRecommendationCommand,
  RecommendationView
> {
  constructor(
    private readonly membership: MembershipService,
    private readonly audit: AuditTrailService,
    @Inject(RECOMMENDATION_REPOSITORY) private readonly recommendations: IRecommendationRepository,
  ) {}

  execute({ actor, recommendationId, reason }: WithdrawRecommendationCommand): Promise<RecommendationView> {
    return this.membership.asMember(actor, async (tx, { member, scope }) => {
      requirePrudentOperator(member);
      const r = await this.recommendations.findByIdForUpdate(
        RecommendationId.fromString(recommendationId),
        tx,
      );
      if (!r || !(await canSeeTransaction(tx, member, r.transactionId))) throw recommendationNotFound();
      r.withdraw(reason, member.userId, new Date());
      await this.recommendations.saveInTransaction(r, tx);
      await this.audit.recordEvents(tx, scope, r);
      return recommendationView(tx, member, recommendationId);
    });
  }
}
