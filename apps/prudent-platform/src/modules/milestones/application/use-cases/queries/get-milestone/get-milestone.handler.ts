import { Injectable } from '@nestjs/common';
import type { Milestone as MilestoneView } from '@ark-prudent/contracts';
import { todayUtc } from '../../../../../../application/clock';
import type { IUseCase } from '../../../../../../application/ports/use-case.interface';
import { MembershipService } from '../../../../../organizations/application/membership.service';
import { milestoneView } from '../../../milestone-views';
import { GetMilestoneQuery } from './get-milestone.query';

@Injectable()
export class GetMilestoneHandler implements IUseCase<GetMilestoneQuery, MilestoneView> {
  constructor(private readonly membership: MembershipService) {}

  execute({ actor, milestoneId }: GetMilestoneQuery): Promise<MilestoneView> {
    return this.membership.asMember(actor, (tx, { member }) =>
      milestoneView(tx, member, milestoneId, todayUtc()),
    );
  }
}
