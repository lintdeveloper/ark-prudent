import { Injectable } from '@nestjs/common';
import type { ActorContext } from '@ark-prudent/auth';
import { ApiException } from '../../infrastructure/api-exception';
import { MembershipService } from '../organizations/application/membership.service';
import { exposureByInvestor, outstandingPrincipal, toWire, totalExposure } from './domain/exposure';
import { readTransactions } from './infrastructure/persistence/transaction-read';

const CURRENCY = 'NGN';

/**
 * Exposure read model. Computed on every request from the same scoped read model the transaction
 * endpoints use, so a dashboard figure and the transactions behind it cannot disagree.
 */
@Injectable()
export class ExposureService {
  constructor(private readonly membership: MembershipService) {}

  /** An investor's (or investee's) own book: only transactions it may see. */
  portfolio(actor: ActorContext) {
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

  /** Prudent's whole book, with one line per investor. */
  book(actor: ActorContext) {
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
