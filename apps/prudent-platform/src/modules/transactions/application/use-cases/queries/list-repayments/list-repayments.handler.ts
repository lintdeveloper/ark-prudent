import { Injectable } from '@nestjs/common';
import type { Repayment } from '@ark-prudent/contracts';
import type { IUseCase } from '../../../../../../application/ports/use-case.interface';
import { MembershipService } from '../../../../../organizations/application/membership.service';
import { readRepayments } from '../../../../infrastructure/persistence/repayment-read';
import { readTransactions } from '../../../../infrastructure/persistence/transaction-read';
import { transactionNotFound } from '../../../transaction-access';
import { ListRepaymentsQuery } from './list-repayments.query';

/** The repayment ledger of a visible transaction. */
@Injectable()
export class ListRepaymentsHandler implements IUseCase<ListRepaymentsQuery, Repayment[]> {
  constructor(private readonly membership: MembershipService) {}

  execute({ actor, transactionId }: ListRepaymentsQuery): Promise<Repayment[]> {
    return this.membership.asMember(actor, async (tx, { member }) => {
      if ((await readTransactions(tx, member, transactionId)).length === 0) throw transactionNotFound();
      return readRepayments(tx, transactionId);
    });
  }
}
