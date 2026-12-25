import { Inject, Injectable } from '@nestjs/common';
import type { Transaction } from '@ark-prudent/contracts';
import type { IUseCase } from '../../../../../../application/ports/use-case.interface';
import { ApiException } from '../../../../../../infrastructure/api-exception';
import { AuditTrailService } from '../../../../../audit/application/audit-trail.service';
import { MembershipService } from '../../../../../organizations/application/membership.service';
import { requirePrudentOperator } from '../../../../../organizations/domain/membership';
import { Transaction as TransactionAggregate } from '../../../../domain/model';
import { type ITransactionRepository, TRANSACTION_REPOSITORY } from '../../../../domain/repositories';
import { readTransactions, toTransactionWire } from '../../../../infrastructure/persistence/transaction-read';
import { OpenTransactionCommand } from './open-transaction.command';

/**
 * Open a transaction. The aggregate decides whether it may exist (parties, dates, amounts) and
 * creates the investor's access with it; the repository writes both, and the audit entry goes in
 * the same database transaction.
 */
@Injectable()
export class OpenTransactionHandler implements IUseCase<OpenTransactionCommand, Transaction> {
  constructor(
    private readonly membership: MembershipService,
    private readonly audit: AuditTrailService,
    @Inject(TRANSACTION_REPOSITORY) private readonly repository: ITransactionRepository,
  ) {}

  execute({ actor, input }: OpenTransactionCommand): Promise<Transaction> {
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
      await this.audit.recordEvents(tx, scope, transaction);
      const [view] = await readTransactions(tx, member, transaction.id.value);
      return toTransactionWire(view!);
    });
  }
}
