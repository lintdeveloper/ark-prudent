import { Injectable } from '@nestjs/common';
import type { Milestone as MilestoneView } from '@ark-prudent/contracts';
import { todayUtc } from '../../../../../../application/clock';
import type { IUseCase } from '../../../../../../application/ports/use-case.interface';
import { MembershipService } from '../../../../../organizations/application/membership.service';
import { milestoneViews } from '../../../milestone-views';
import { ListMilestonesQuery } from './list-milestones.query';

/** Every milestone across the transactions the caller can see: a portfolio's upcoming and overdue obligations. */
@Injectable()
export class ListMilestonesHandler implements IUseCase<ListMilestonesQuery, MilestoneView[]> {
  constructor(private readonly membership: MembershipService) {}

  execute({ actor, filter }: ListMilestonesQuery): Promise<MilestoneView[]> {
    return this.membership.asMember(actor, (tx, { member }) =>
      milestoneViews(tx, member, filter, todayUtc()),
    );
  }
}
