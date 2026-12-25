import type { Page } from '../../../../../../infrastructure/response-envelope';
import { Injectable } from '@nestjs/common';
import type { ActivityEntry } from '@ark-prudent/contracts';
import type { IUseCase } from '../../../../../../application/ports/use-case.interface';
import { MembershipService } from '../../../../../organizations/application/membership.service';
import { requireVisibleTransaction } from '../../../../../transactions/infrastructure/persistence/visibility';
import { readTransactionActivity } from '../../../../infrastructure/persistence/activity-read';
import { GetTransactionActivityQuery } from './get-transaction-activity.query';

/**
 * The history of monitoring activity and performance on one transaction (assessment §3A, §6): who
 * did what and when, from the tamper-evident audit trail, for both parties and Prudent.
 */
@Injectable()
export class GetTransactionActivityHandler implements IUseCase<
  GetTransactionActivityQuery,
  Page<ActivityEntry>
> {
  constructor(private readonly membership: MembershipService) {}

  execute({ actor, transactionId, page }: GetTransactionActivityQuery): Promise<Page<ActivityEntry>> {
    return this.membership.asMember(actor, async (tx, { member }) => {
      await requireVisibleTransaction(tx, member, transactionId);
      return readTransactionActivity(tx, member, transactionId, page);
    });
  }
}
