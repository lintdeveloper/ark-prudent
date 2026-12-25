import { Injectable } from '@nestjs/common';
import type { TransactionMarket } from '@ark-prudent/contracts';
import type { IUseCase } from '../../../../../../application/ports/use-case.interface';
import { ApiException } from '../../../../../../infrastructure/api-exception';
import { MembershipService } from '../../../../../organizations/application/membership.service';
import { readTransactions } from '../../../../../transactions/infrastructure/persistence/transaction-read';
import { loadValuer, todayUtc } from '../../../transaction-valuer';
import { GetTransactionMarketQuery } from './get-transaction-market.query';

/** One transaction valued at market. Follows the transaction's visibility: nobody values a deal they cannot see. */
@Injectable()
export class GetTransactionMarketHandler implements IUseCase<GetTransactionMarketQuery, TransactionMarket> {
  constructor(private readonly membership: MembershipService) {}

  execute({ actor, transactionId }: GetTransactionMarketQuery): Promise<TransactionMarket> {
    return this.membership.asMember(actor, async (tx, { member }) => {
      const [transaction] = await readTransactions(tx, member, transactionId);
      if (!transaction) throw new ApiException('not_found', { message: 'Transaction not found.' });
      return (await loadValuer(tx, todayUtc()))(transaction);
    });
  }
}
