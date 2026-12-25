import { Inject, Injectable } from '@nestjs/common';
import type { ActorContext } from '@ark-prudent/auth';
import { type AccessGrant, type CreateTransactionRequest, type Transaction } from '@ark-prudent/contracts';
import { ApiException } from '../../infrastructure/api-exception';
import { AuditTrailService } from '../audit/audit-trail.service';
import { requirePrudentOperator } from '../organizations/domain/membership';
import { MembershipService } from '../organizations/application/membership.service';
import { iso, readTransactions, toTransactionWire } from './infrastructure/persistence/transaction-read';
import { Transaction as TransactionAggregate } from './domain/model';
import { type ITransactionRepository, TRANSACTION_REPOSITORY } from './domain/repositories';
import { visibleGrants } from './infrastructure/persistence/visibility';

export const notFound = () => new ApiException('not_found', { message: 'Transaction not found.' });

@Injectable()
export class TransactionsService {
  constructor(
    private readonly membership: MembershipService,
    private readonly audit: AuditTrailService,
    @Inject(TRANSACTION_REPOSITORY) private readonly repository: ITransactionRepository,
  ) {}

  list(actor: ActorContext): Promise<Transaction[]> {
    return this.membership.asMember(actor, async (tx, { member }) =>
      (await readTransactions(tx, member)).map(toTransactionWire),
    );
  }

  /** A transaction the caller may not see is reported as NOT FOUND, so its existence does not leak. */
  get(actor: ActorContext, id: string): Promise<Transaction> {
    return this.membership.asMember(actor, async (tx, { member }) => {
      const [view] = await readTransactions(tx, member, id);
      if (!view) throw notFound();
      return toTransactionWire(view);
    });
  }

  /**
   * Open a transaction. The aggregate decides whether it may exist (parties, dates, amounts) and
   * creates the investor's access with it; the repository writes both, and the audit entry goes in
   * the same database transaction.
   */
  create(actor: ActorContext, input: CreateTransactionRequest): Promise<Transaction> {
    return this.membership.asMember(actor, async (tx, { member, scope }) => {
      requirePrudentOperator(member);
      const parties = await this.repository.findParties(
        [input.investeeOrganizationId, input.investorOrganizationId],
        tx,
      );
      const transaction = TransactionAggregate.open({
        tenantId: scope.tenantId,
        reference: input.reference,
        investee: parties.get(input.investeeOrganizationId),
        investor: parties.get(input.investorOrganizationId),
        commodity: input.commodity,
        unit: input.unit,
        currency: input.currency,
        capitalDeployed: input.capitalDeployed,
        expectedVolume: input.expectedVolume,
        procurementPrice: input.procurementPrice,
        projectedSalePrice: input.projectedSalePrice,
        startDate: input.startDate,
        maturityDate: input.maturityDate,
        deviationThresholdBps: input.deviationThresholdBps,
        agreementReference: input.agreementReference,
        byUserId: member.userId,
      });
      if (!(await this.repository.createInTransaction(transaction, tx)))
        throw new ApiException('reference_taken', {
          message: `A transaction with reference ${input.reference} already exists.`,
          fields: [{ field: 'reference', code: 'invalid_value', message: 'This reference is already used.' }],
        });
      // The aggregate's events are the audit entries, written in the same database transaction.
      for (const event of transaction.pullDomainEvents())
        await this.audit.record(tx, scope, event.getEventName(), event.payload as Record<string, unknown>);
      const [view] = await readTransactions(tx, member, transaction.id.value);
      return toTransactionWire(view!);
    });
  }

  /** Who has access to a transaction's records. Investees see every investor; an investor sees its own grant. */
  accessGrants(actor: ActorContext, id: string): Promise<AccessGrant[]> {
    return this.membership.asMember(actor, async (tx, { member }) => {
      if ((await readTransactions(tx, member, id)).length === 0) throw notFound();
      const rows = await tx.$queryRaw<
        {
          id: string;
          transactionId: string;
          investorId: string;
          investorName: string;
          agreementReference: string;
          status: 'active' | 'ended';
          effectiveFrom: Date | string;
          effectiveTo: Date | string | null;
          endedAt: Date | string | null;
          endReason: string | null;
          createdAt: Date;
        }[]
      >`
        SELECT g.id::text AS id, g.transaction_id::text AS "transactionId", g.investor_org_id::text AS "investorId",
               o.name AS "investorName", g.agreement_reference AS "agreementReference", g.status,
               g.effective_from AS "effectiveFrom", g.effective_to AS "effectiveTo", g.ended_at AS "endedAt",
               g.end_reason AS "endReason", g.created_at AS "createdAt"
          FROM transaction_access_grants g
          JOIN organizations o ON o.id = g.investor_org_id
         WHERE g.transaction_id = ${id}::uuid AND ${visibleGrants(member)}
         ORDER BY g.effective_from, g.id`;
      return rows.map((r) => ({
        id: r.id,
        transactionId: r.transactionId,
        investor: { id: r.investorId, name: r.investorName },
        agreementReference: r.agreementReference,
        status: r.status,
        effectiveFrom: iso(r.effectiveFrom)!,
        effectiveTo: iso(r.effectiveTo),
        endedAt: iso(r.endedAt),
        endReason: r.endReason,
        createdAt: r.createdAt.toISOString(),
      }));
    });
  }
}
