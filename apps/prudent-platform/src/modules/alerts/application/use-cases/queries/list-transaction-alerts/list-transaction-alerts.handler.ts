import { Injectable } from '@nestjs/common';
import type { RiskAlert as AlertView } from '@ark-prudent/contracts';
import type { IUseCase } from '../../../../../../application/ports/use-case.interface';
import { MembershipService } from '../../../../../organizations/application/membership.service';
import { readAlerts } from '../../../../infrastructure/persistence/alert-read';
import { requireVisibleTransaction } from '../../../../../transactions/infrastructure/persistence/visibility';
import { ListTransactionAlertsQuery } from './list-transaction-alerts.query';

/** Alerts on one visible transaction; a transaction the caller cannot see is a 404. */
@Injectable()
export class ListTransactionAlertsHandler implements IUseCase<ListTransactionAlertsQuery, AlertView[]> {
  constructor(private readonly membership: MembershipService) {}

  execute({ actor, transactionId }: ListTransactionAlertsQuery): Promise<AlertView[]> {
    return this.membership.asMember(actor, async (tx, { member }) => {
      await requireVisibleTransaction(tx, member, transactionId);
      return readAlerts(tx, member, { transactionId });
    });
  }
}
