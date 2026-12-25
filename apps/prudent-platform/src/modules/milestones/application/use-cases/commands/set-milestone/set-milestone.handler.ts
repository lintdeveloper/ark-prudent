import { Inject, Injectable } from '@nestjs/common';
import type { Milestone as MilestoneView } from '@ark-prudent/contracts';
import { todayUtc } from '../../../../../../application/clock';
import type { IUseCase } from '../../../../../../application/ports/use-case.interface';
import { AuditTrailService } from '../../../../../audit/application/audit-trail.service';
import { MembershipService } from '../../../../../organizations/application/membership.service';
import { requirePrudentOperator } from '../../../../../organizations/domain/membership';
import { requireActiveTransaction } from '../../../../../transactions/infrastructure/persistence/visibility';
import { Milestone } from '../../../../domain/model';
import { type IMilestoneRepository, MILESTONE_REPOSITORY } from '../../../../domain/repositories';
import { milestoneView } from '../../../milestone-views';
import { SetMilestoneCommand } from './set-milestone.command';

/** Prudent sets a milestone on a transaction (assessment §6 step 2): what is due, and by when. */
@Injectable()
export class SetMilestoneHandler implements IUseCase<SetMilestoneCommand, MilestoneView> {
  constructor(
    private readonly membership: MembershipService,
    private readonly audit: AuditTrailService,
    @Inject(MILESTONE_REPOSITORY) private readonly milestones: IMilestoneRepository,
  ) {}

  execute({ actor, transactionId, input }: SetMilestoneCommand): Promise<MilestoneView> {
    return this.membership.asMember(actor, async (tx, { member, scope }) => {
      requirePrudentOperator(member);
      // Visible and still active, locked FOR SHARE against a closure (ADR-033).
      await requireActiveTransaction(tx, member, transactionId);
      const terms = (await this.milestones.findTerms(transactionId, tx))!;
      const milestone = Milestone.set({
        tenantId: scope.tenantId,
        transactionId,
        terms,
        kind: input.kind,
        title: input.title,
        description: input.description,
        dueDate: input.dueDate,
        targetVolume: input.kind === 'procurement' ? input.targetVolume : undefined,
        targetAmount: input.kind === 'repayment' ? input.targetAmount : undefined,
        byUserId: member.userId,
        now: new Date(),
      });
      await this.milestones.createInTransaction(milestone, tx);
      await this.audit.recordEvents(tx, scope, milestone);
      return milestoneView(tx, member, milestone.id.value, todayUtc());
    });
  }
}
