import { Injectable } from '@nestjs/common';
import type { MarketExposure } from '@ark-prudent/contracts';
import type { IUseCase } from '../../../../../../application/ports/use-case.interface';
import { MembershipService } from '../../../../../organizations/application/membership.service';
import { readTransactions } from '../../../../../transactions/infrastructure/persistence/transaction-read';
import { aggregate } from '../../../../domain/valuation';
import { loadValuer, todayUtc } from '../../../transaction-valuer';
import { GetMarketExposureQuery } from './get-market-exposure.query';

/**
 * Every ACTIVE transaction the caller can see, valued at market and grouped by commodity and unit.
 * A closed transaction (ADR-033) is repaid and its stock sold: valuing its last verified volume
 * would count goods that no longer exist, so it is left out, as it is from nothing else it is read in.
 */
@Injectable()
export class GetMarketExposureHandler implements IUseCase<GetMarketExposureQuery, MarketExposure> {
  constructor(private readonly membership: MembershipService) {}

  execute({ actor }: GetMarketExposureQuery): Promise<MarketExposure> {
    return this.membership.asMember(actor, async (tx, { member }) => {
      const value = await loadValuer(tx, todayUtc());
      const active = (await readTransactions(tx, member)).filter((t) => t.status === 'active');
      return aggregate(await Promise.all(active.map(value)));
    });
  }
}
