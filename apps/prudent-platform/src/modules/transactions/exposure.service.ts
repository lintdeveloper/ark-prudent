import { Injectable } from '@nestjs/common';
import type { ActorContext } from '@ark-prudent/auth';
import { ProblemCode } from '@ark-prudent/contracts';
import { ProblemException } from '../../infrastructure/problem-details.filter';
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
      // The ORGANIZATION must agree with the route's roles: a token carrying an extra role must not
      // present a Prudent member's view as a portfolio.
      if (member.organization.kind === 'PRUDENT')
        throw new ProblemException(403, ProblemCode.Forbidden, 'Prudent staff use the book exposure');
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
      // Only a Prudent member's view IS the whole book. An investor token carrying an extra Prudent
      // role would otherwise get its own portfolio labelled as the book.
      if (member.organization.kind !== 'PRUDENT')
        throw new ProblemException(403, ProblemCode.Forbidden, 'Only Prudent staff can read the book');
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
