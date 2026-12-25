import { Injectable } from '@nestjs/common';
import type { PortfolioExposure } from '@ark-prudent/contracts';
import type { IUseCase } from '../../../../../../application/ports/use-case.interface';
import { ApiException } from '../../../../../../infrastructure/api-exception';
import { MembershipService } from '../../../../../organizations/application/membership.service';
import { outstandingPrincipal, toWire, totalExposure } from '../../../../domain/exposure';
import { readTransactions } from '../../../../infrastructure/persistence/transaction-read';
import { GetPortfolioExposureQuery } from './get-portfolio-exposure.query';

const CURRENCY = 'NGN';

/**
 * An investor's (or investee's) own book: only transactions it may see. Computed on every request
 * from the same scoped read model the transaction endpoints use, so the figures cannot disagree.
 */
@Injectable()
export class GetPortfolioExposureHandler implements IUseCase<GetPortfolioExposureQuery, PortfolioExposure> {
  constructor(private readonly membership: MembershipService) {}

  execute({ actor }: GetPortfolioExposureQuery): Promise<PortfolioExposure> {
    return this.membership.asMember(actor, async (tx, { member }) => {
      // Defence in depth: the route already requires an investor or investee membership.
      if (member.organization.type === 'prudent')
        throw new ApiException('forbidden', { message: 'Prudent staff use the book exposure.' });
      const views = await readTransactions(tx, member);
      const positions = views.map((v) => ({ capitalDeployed: v.capital, principalRepaid: v.repaid }));
      return {
        organization: { id: member.organization.id, name: member.organization.name },
        totals: toWire(totalExposure(positions), CURRENCY),
        transactions: views.map((v) => ({
          id: v.id,
          reference: v.reference,
          outstandingPrincipal: outstandingPrincipal({
            capitalDeployed: v.capital,
            principalRepaid: v.repaid,
          }).toString(),
          currency: v.currency,
        })),
      };
    });
  }
}
