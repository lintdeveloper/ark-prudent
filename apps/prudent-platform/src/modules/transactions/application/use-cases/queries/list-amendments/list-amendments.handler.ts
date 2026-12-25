import { Injectable } from '@nestjs/common';
import type { TransactionAmendment } from '@ark-prudent/contracts';
import type { IUseCase } from '../../../../../../application/ports/use-case.interface';
import { MembershipService } from '../../../../../organizations/application/membership.service';
import { readAmendments } from '../../../../infrastructure/persistence/amendment-read';
import { readTransactions } from '../../../../infrastructure/persistence/transaction-read';
import { transactionNotFound } from '../../../transaction-access';
import { ListAmendmentsQuery } from './list-amendments.query';

/** The corrections and amendments to a visible transaction: both parties read the same history. */
@Injectable()
export class ListAmendmentsHandler implements IUseCase<ListAmendmentsQuery, TransactionAmendment[]> {
  constructor(private readonly membership: MembershipService) {}

  execute({ actor, transactionId }: ListAmendmentsQuery): Promise<TransactionAmendment[]> {
    return this.membership.asMember(actor, async (tx, { member }) => {
      if ((await readTransactions(tx, member, transactionId)).length === 0) throw transactionNotFound();
      return readAmendments(tx, transactionId);
    });
  }
}
