import type { Page } from '../../../../../../infrastructure/response-envelope';
import { Injectable } from '@nestjs/common';
import type { RiskAlert as AlertView } from '@ark-prudent/contracts';
import type { IUseCase } from '../../../../../../application/ports/use-case.interface';
import { MembershipService } from '../../../../../organizations/application/membership.service';
import { readAlertPage } from '../../../../infrastructure/persistence/alert-read';
import { requireVisibleTransaction } from '../../../../../transactions/infrastructure/persistence/visibility';
import { ListTransactionAlertsQuery } from './list-transaction-alerts.query';

/** Alerts on one visible transaction; a transaction the caller cannot see is a 404. */
@Injectable()
export class ListTransactionAlertsHandler implements IUseCase<ListTransactionAlertsQuery, Page<AlertView>> {
  constructor(private readonly membership: MembershipService) {}

  execute({ actor, transactionId, page }: ListTransactionAlertsQuery): Promise<Page<AlertView>> {
    return this.membership.asMember(actor, async (tx, { member }) => {
      await requireVisibleTransaction(tx, member, transactionId);
      return readAlertPage(tx, member, { transactionId }, page);
    });
  }
}
