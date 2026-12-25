import { Injectable } from '@nestjs/common';
import type { MarketSeries } from '@ark-prudent/contracts';
import type { IUseCase } from '../../../../../../application/ports/use-case.interface';
import { MembershipService } from '../../../../../organizations/application/membership.service';
import {
  readObservations,
  readSeries,
  toMarketSeries,
} from '../../../../infrastructure/persistence/market-read';
import { todayUtc } from '../../../transaction-valuer';
import { ListSeriesQuery } from './list-series.query';

/** Every price series with its latest value and freshness. Global reference data: any signed-in role. */
@Injectable()
export class ListSeriesHandler implements IUseCase<ListSeriesQuery, MarketSeries[]> {
  constructor(private readonly membership: MembershipService) {}

  execute({ actor }: ListSeriesQuery): Promise<MarketSeries[]> {
    return this.membership.asMember(actor, async (tx) => {
      const today = todayUtc();
      return Promise.all(
        (await readSeries(tx)).map(async (s) =>
          toMarketSeries(s, (await readObservations(tx, s.code)).at(-1), today),
        ),
      );
    });
  }
}
