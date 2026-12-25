import { Injectable } from '@nestjs/common';
import type { BookExposure } from '@ark-prudent/contracts';
import type { IUseCase } from '../../../../../../application/ports/use-case.interface';
import { ApiException } from '../../../../../../infrastructure/api-exception';
import { MembershipService } from '../../../../../organizations/application/membership.service';
import { exposureByInvestor, toWire, totalExposure } from '../../../../domain/exposure';
import { readTransactions } from '../../../../infrastructure/persistence/transaction-read';
import { GetBookExposureQuery } from './get-book-exposure.query';

const CURRENCY = 'NGN';

/** Prudent's whole book, with one line per investor. */
@Injectable()
export class GetBookExposureHandler implements IUseCase<GetBookExposureQuery, BookExposure> {
  constructor(private readonly membership: MembershipService) {}

  execute({ actor }: GetBookExposureQuery): Promise<BookExposure> {
    return this.membership.asMember(actor, async (tx, { member }) => {
      // Only a Prudent member's view IS the whole book (defence in depth behind the route's roles).
      if (member.organization.type !== 'prudent')
        throw new ApiException('forbidden', { message: 'Only Prudent staff can read the book.' });
      const views = await readTransactions(tx, member);
      const positions = views.map((v) => ({
        capitalDeployed: v.capital,
        principalRepaid: v.repaid,
        investorId: v.investor.id,
        investorName: v.investor.name,
      }));
      return {
        totals: toWire(totalExposure(positions), CURRENCY),
        byInvestor: exposureByInvestor(positions).map((g) => ({
          id: g.id,
          name: g.name,
          totals: toWire(g.totals, CURRENCY),
        })),
      };
    });
  }
}
