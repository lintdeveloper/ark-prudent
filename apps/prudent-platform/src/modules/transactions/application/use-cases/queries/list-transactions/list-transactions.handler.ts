import { Injectable } from '@nestjs/common';
import type { Transaction } from '@ark-prudent/contracts';
import type { IUseCase } from '../../../../../../application/ports/use-case.interface';
import type { Page } from '../../../../../../infrastructure/response-envelope';
import { MembershipService } from '../../../../../organizations/application/membership.service';
import { readTransactionPage } from '../../../../infrastructure/persistence/transaction-read';
import { ListTransactionsQuery } from './list-transactions.query';

/**
 * Prudent: the whole book. Investor: transactions it holds an active grant for. Investee: its own.
 * One page at a time, sought in SQL by reference then id (ADR-035).
 */
@Injectable()
export class ListTransactionsHandler implements IUseCase<ListTransactionsQuery, Page<Transaction>> {
  constructor(private readonly membership: MembershipService) {}

  execute({ actor, page }: ListTransactionsQuery): Promise<Page<Transaction>> {
    return this.membership.asMember(actor, (tx, { member }) => readTransactionPage(tx, member, page));
  }
}
