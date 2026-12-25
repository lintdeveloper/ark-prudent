import { Inject, Injectable } from '@nestjs/common';
import type { Milestone as MilestoneView } from '@ark-prudent/contracts';
import { todayUtc } from '../../../../../../application/clock';
import type { IUseCase } from '../../../../../../application/ports/use-case.interface';
import { AuditTrailService } from '../../../../../audit/application/audit-trail.service';
import { MembershipService } from '../../../../../organizations/application/membership.service';
import { requirePrudentOperator } from '../../../../../organizations/domain/membership';
import { type IMilestoneRepository, MILESTONE_REPOSITORY } from '../../../../domain/repositories';
import { MilestoneId } from '../../../../domain/value-objects';
import { findReportForConfirmation } from '../../../../infrastructure/persistence/milestone-read';
import { milestoneNotFound, milestoneView } from '../../../milestone-views';
import { AchieveMilestoneCommand } from './achieve-milestone.command';

/**
 * Confirm a commercial activity from a published report on the same transaction. Unverified
 * information never moves a milestone (A3): a draft, submitted or superseded report is refused,
 * here and again by the database.
 */
@Injectable()
export class AchieveMilestoneHandler implements IUseCase<AchieveMilestoneCommand, MilestoneView> {
  constructor(
    private readonly membership: MembershipService,
    private readonly audit: AuditTrailService,
    @Inject(MILESTONE_REPOSITORY) private readonly milestones: IMilestoneRepository,
  ) {}

  execute({ actor, milestoneId, input }: AchieveMilestoneCommand): Promise<MilestoneView> {
    return this.membership.asMember(actor, async (tx, { member, scope }) => {
      requirePrudentOperator(member);
      const milestone = await this.milestones.findByIdForUpdate(MilestoneId.fromString(milestoneId), tx);
      if (!milestone) throw milestoneNotFound();
      const report = (await findReportForConfirmation(tx, input.reportId)) ?? {
        id: input.reportId,
        transactionId: '',
        status: 'missing',
      };
      milestone.achieve(report, input.note, member.userId, new Date());
      await this.milestones.saveInTransaction(milestone, tx);
      await this.audit.recordEvents(tx, scope, milestone);
      return milestoneView(tx, member, milestoneId, todayUtc());
    });
  }
}
