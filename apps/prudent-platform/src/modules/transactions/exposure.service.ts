import { Injectable } from '@nestjs/common';
import type { ActorContext } from '@ark-prudent/auth';
import { MembershipService } from '../organizations/membership.service';
import { exposureByInvestor, outstandingPrincipal, toWire, totalExposure } from './exposure';
import { readTransactions } from './transaction-read';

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
      const views = await readTransactions(tx, member);
      const positions = views.map((v) => ({ capitalDeployedKobo: v.capital, principalRepaidKobo: v.repaid }));
      return {
        organization: { id: member.organization.id, name: member.organization.name },
        totals: toWire(totalExposure(positions), CURRENCY),
        transactions: views.map((v) => ({
          id: v.id,
          reference: v.reference,
          outstandingPrincipalKobo: outstandingPrincipal({
            capitalDeployedKobo: v.capital,
            principalRepaidKobo: v.repaid,
          }).toString(),
        })),
      };
    });
  }

  /** Prudent's whole book, with one line per investor. */
  book(actor: ActorContext) {
    return this.membership.asMember(actor, async (tx, { member }) => {
      const views = await readTransactions(tx, member);
      const positions = views.map((v) => ({
        capitalDeployedKobo: v.capital,
        principalRepaidKobo: v.repaid,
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
