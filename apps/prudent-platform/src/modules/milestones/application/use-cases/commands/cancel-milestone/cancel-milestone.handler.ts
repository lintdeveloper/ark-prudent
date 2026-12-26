import { Inject, Injectable } from '@nestjs/common';
import type { Milestone as MilestoneView } from '@ark-prudent/contracts';
import { todayUtc } from '../../../../../../application/clock';
import type { IUseCase } from '../../../../../../application/ports/use-case.interface';
import { AuditTrailService } from '../../../../../audit/application/audit-trail.service';
import { MembershipService } from '../../../../../organizations/application/membership.service';
import { requirePrudentOperator } from '../../../../../organizations/domain/membership';
import { type IMilestoneRepository, MILESTONE_REPOSITORY } from '../../../../domain/repositories';
import { MilestoneId } from '../../../../domain/value-objects';
import { milestoneNotFound, milestoneView, requireNotMetToCancel } from '../../../milestone-views';
import { CancelMilestoneCommand } from './cancel-milestone.command';

/** A milestone that no longer applies is cancelled with a reason, never deleted. */
@Injectable()
export class CancelMilestoneHandler implements IUseCase<CancelMilestoneCommand, MilestoneView> {
  constructor(
    private readonly membership: MembershipService,
    private readonly audit: AuditTrailService,
    @Inject(MILESTONE_REPOSITORY) private readonly milestones: IMilestoneRepository,
  ) {}

  execute({ actor, milestoneId, reason }: CancelMilestoneCommand): Promise<MilestoneView> {
    return this.membership.asMember(actor, async (tx, { member, scope }) => {
      requirePrudentOperator(member);
      const milestone = await this.milestones.findByIdForUpdate(MilestoneId.fromString(milestoneId), tx);
      if (!milestone) throw milestoneNotFound();
      await requireNotMetToCancel(tx, member, milestoneId, todayUtc());
      milestone.cancel(reason, member.userId, new Date());
      await this.milestones.saveInTransaction(milestone, tx);
      await this.audit.recordEvents(tx, scope, milestone);
      return milestoneView(tx, member, milestoneId, todayUtc());
    });
  }
}
