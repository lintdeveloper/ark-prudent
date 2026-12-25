import { Injectable } from '@nestjs/common';
import type { Transaction } from '@ark-prudent/contracts';
import type { IUseCase } from '../../../../../../application/ports/use-case.interface';
import { MembershipService } from '../../../../../organizations/application/membership.service';
import { readTransactions, toTransactionWire } from '../../../../infrastructure/persistence/transaction-read';
import { transactionNotFound } from '../../../transaction-access';
import { GetTransactionQuery } from './get-transaction.query';

@Injectable()
export class GetTransactionHandler implements IUseCase<GetTransactionQuery, Transaction> {
  constructor(private readonly membership: MembershipService) {}

  execute({ actor, transactionId }: GetTransactionQuery): Promise<Transaction> {
    return this.membership.asMember(actor, async (tx, { member }) => {
      const [view] = await readTransactions(tx, member, transactionId);
      if (!view) throw transactionNotFound();
      return toTransactionWire(view);
    });
  }
}
