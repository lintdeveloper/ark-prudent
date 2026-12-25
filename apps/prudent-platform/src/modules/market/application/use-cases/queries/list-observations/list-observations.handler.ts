import { Injectable } from '@nestjs/common';
import type { SeriesObservation } from '@ark-prudent/contracts';
import type { IUseCase } from '../../../../../../application/ports/use-case.interface';
import { ApiException } from '../../../../../../infrastructure/api-exception';
import { MembershipService } from '../../../../../organizations/application/membership.service';
import {
  readObservations,
  readSeries,
  toObservation,
} from '../../../../infrastructure/persistence/market-read';
import { ListObservationsQuery } from './list-observations.query';

/** One series' observations (latest revision per period), oldest first, optionally within a range. */
@Injectable()
export class ListObservationsHandler implements IUseCase<ListObservationsQuery, SeriesObservation[]> {
  constructor(private readonly membership: MembershipService) {}

  execute({ actor, code, range }: ListObservationsQuery): Promise<SeriesObservation[]> {
    return this.membership.asMember(actor, async (tx) => {
      const series = (await readSeries(tx)).find((s) => s.code === code);
      if (!series) throw new ApiException('not_found', { message: 'Price series not found.' });
      return (await readObservations(tx, code, range)).map((o) => toObservation(series, o));
    });
  }
}
