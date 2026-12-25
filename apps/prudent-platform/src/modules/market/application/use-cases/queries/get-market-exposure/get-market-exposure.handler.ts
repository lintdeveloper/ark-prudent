import { Injectable } from '@nestjs/common';
import type { MarketExposure } from '@ark-prudent/contracts';
import type { IUseCase } from '../../../../../../application/ports/use-case.interface';
import { MembershipService } from '../../../../../organizations/application/membership.service';
import { readTransactions } from '../../../../../transactions/infrastructure/persistence/transaction-read';
import { aggregate } from '../../../../domain/valuation';
import { loadValuer, todayUtc } from '../../../transaction-valuer';
import { GetMarketExposureQuery } from './get-market-exposure.query';

/** Every transaction the caller can see, valued at market and grouped by commodity and unit. */
@Injectable()
export class GetMarketExposureHandler implements IUseCase<GetMarketExposureQuery, MarketExposure> {
  constructor(private readonly membership: MembershipService) {}

  execute({ actor }: GetMarketExposureQuery): Promise<MarketExposure> {
    return this.membership.asMember(actor, async (tx, { member }) => {
      const value = await loadValuer(tx, todayUtc());
      return aggregate(await Promise.all((await readTransactions(tx, member)).map(value)));
    });
  }
}
