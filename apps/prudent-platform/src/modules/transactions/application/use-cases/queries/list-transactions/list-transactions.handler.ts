import { Injectable } from '@nestjs/common';
import type { Transaction } from '@ark-prudent/contracts';
import type { IUseCase } from '../../../../../../application/ports/use-case.interface';
import { MembershipService } from '../../../../../organizations/application/membership.service';
import { readTransactions, toTransactionWire } from '../../../../infrastructure/persistence/transaction-read';
import { ListTransactionsQuery } from './list-transactions.query';

/** Prudent: the whole book. Investor: transactions it holds an active grant for. Investee: its own. */
@Injectable()
export class ListTransactionsHandler implements IUseCase<ListTransactionsQuery, Transaction[]> {
  constructor(private readonly membership: MembershipService) {}

  execute({ actor }: ListTransactionsQuery): Promise<Transaction[]> {
    return this.membership.asMember(actor, async (tx, { member }) =>
      (await readTransactions(tx, member)).map(toTransactionWire),
    );
  }
}
