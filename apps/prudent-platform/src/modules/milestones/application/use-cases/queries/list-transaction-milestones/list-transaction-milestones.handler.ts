import { Injectable } from '@nestjs/common';
import type { Milestone as MilestoneView } from '@ark-prudent/contracts';
import { todayUtc } from '../../../../../../application/clock';
import type { IUseCase } from '../../../../../../application/ports/use-case.interface';
import { MembershipService } from '../../../../../organizations/application/membership.service';
import { requireVisibleTransaction } from '../../../../../transactions/infrastructure/persistence/visibility';
import { milestoneViews } from '../../../milestone-views';
import { ListTransactionMilestonesQuery } from './list-transaction-milestones.query';

/** A transaction's milestones, by due date, with progress. A transaction the caller cannot see is a 404. */
@Injectable()
export class ListTransactionMilestonesHandler implements IUseCase<
  ListTransactionMilestonesQuery,
  MilestoneView[]
> {
  constructor(private readonly membership: MembershipService) {}

  execute({ actor, transactionId }: ListTransactionMilestonesQuery): Promise<MilestoneView[]> {
    return this.membership.asMember(actor, async (tx, { member }) => {
      await requireVisibleTransaction(tx, member, transactionId);
      return milestoneViews(tx, member, { transactionId }, todayUtc());
    });
  }
}
