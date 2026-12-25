import { Inject, Injectable } from '@nestjs/common';
import type { Recommendation as RecommendationView } from '@ark-prudent/contracts';
import type { IUseCase } from '../../../../../../application/ports/use-case.interface';
import { ApiException } from '../../../../../../infrastructure/api-exception';
import { AuditTrailService } from '../../../../../audit/application/audit-trail.service';
import { MembershipService } from '../../../../../organizations/application/membership.service';
import { requirePrudentOperator } from '../../../../../organizations/domain/membership';
import { Recommendation } from '../../../../domain/model';
import { type IRecommendationRepository, RECOMMENDATION_REPOSITORY } from '../../../../domain/repositories';
import { recommendationView } from '../../../alert-access';
import { requireActiveTransaction } from '../../../../../transactions/infrastructure/persistence/visibility';
import { RecordRecommendationCommand } from './record-recommendation.command';

/** Prudent records a recommendation naming who acts and, for the investee, by when (ADR-027). */
@Injectable()
export class RecordRecommendationHandler implements IUseCase<
  RecordRecommendationCommand,
  RecommendationView
> {
  constructor(
    private readonly membership: MembershipService,
    private readonly audit: AuditTrailService,
    @Inject(RECOMMENDATION_REPOSITORY) private readonly recommendations: IRecommendationRepository,
  ) {}

  execute({ actor, transactionId, input }: RecordRecommendationCommand): Promise<RecommendationView> {
    return this.membership.asMember(actor, async (tx, { member, scope }) => {
      requirePrudentOperator(member);
      // Visible and still active, locked FOR SHARE against a closure (ADR-033).
      await requireActiveTransaction(tx, member, transactionId);
      if (input.alertId) {
        const [alert] = await tx.$queryRaw<unknown[]>`
          SELECT 1 FROM risk_alerts WHERE id = ${input.alertId}::uuid AND transaction_id = ${transactionId}::uuid`;
        if (!alert)
          throw new ApiException('validation_failed', {
            message: '1 field needs attention.',
            fields: [
              { field: 'alertId', code: 'invalid_value', message: 'Not an alert on this transaction.' },
            ],
          });
      }
      const r = Recommendation.record({
        tenantId: scope.tenantId,
        transactionId,
        alertId: input.alertId ?? null,
        title: input.title,
        action: input.action,
        priority: input.priority,
        responsibleParty: input.responsibleParty,
        dueDate: input.dueDate ?? null,
        byUserId: member.userId,
        now: new Date(),
      });
      await this.recommendations.createInTransaction(r, tx);
      await this.audit.recordEvents(tx, scope, r);
      return recommendationView(tx, member, r.id.value);
    });
  }
}
