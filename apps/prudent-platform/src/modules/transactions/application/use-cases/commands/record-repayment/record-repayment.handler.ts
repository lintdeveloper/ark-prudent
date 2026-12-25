import { Inject, Injectable } from '@nestjs/common';
import type { IUseCase } from '../../../../../../application/ports/use-case.interface';
import { AuditTrailService } from '../../../../../audit/application/audit-trail.service';
import { MembershipService } from '../../../../../organizations/application/membership.service';
import { requirePrudentOperator } from '../../../../../organizations/domain/membership';
import { type ITransactionRepository, TRANSACTION_REPOSITORY } from '../../../../domain/repositories';
import { TransactionId } from '../../../../domain/value-objects';
import { readRepayments } from '../../../../infrastructure/persistence/repayment-read';
import { transactionNotFound } from '../../../transaction-access';
import { RecordRepaymentCommand, type RecordRepaymentResult } from './record-repayment.command';

/**
 * Record a repayment. The Transaction aggregate is loaded with its whole ledger under the
 * transaction row's lock, so concurrent repayments on one transaction are decided one after another,
 * each seeing every earlier one. The aggregate applies the rules (replay by reference, conflict on a
 * changed reference, never beyond the outstanding principal); the trigger
 * `principal_repayments_within_principal` enforces the last one again for any writer.
 */
@Injectable()
export class RecordRepaymentHandler implements IUseCase<RecordRepaymentCommand, RecordRepaymentResult> {
  constructor(
    private readonly membership: MembershipService,
    private readonly audit: AuditTrailService,
    @Inject(TRANSACTION_REPOSITORY) private readonly repository: ITransactionRepository,
  ) {}

  execute({ actor, transactionId, input }: RecordRepaymentCommand): Promise<RecordRepaymentResult> {
    return this.membership.asMember(actor, async (tx, { member, scope }) => {
      requirePrudentOperator(member);
      const transaction = await this.repository.findVisibleForUpdate(
        member,
        TransactionId.fromString(transactionId),
        tx,
      );
      if (!transaction) throw transactionNotFound();
      const { repayment, replayed } = transaction.recordRepayment({
        reference: input.reference,
        amount: input.amount,
        receivedOn: input.receivedOn,
        byUserId: member.userId,
      });
      if (!replayed) {
        await this.repository.saveInTransaction(transaction, tx);
        await this.audit.recordEvents(tx, scope, transaction);
      }
      const row = (await readRepayments(tx, transactionId)).find((r) => r.id === repayment.id.value)!;
      return {
        recorded: {
          ...row,
          transaction: {
            id: transaction.id.value,
            reference: transaction.reference,
            outstandingPrincipal: transaction.outstandingPrincipal.toString(),
            currency: transaction.currency,
          },
        },
        replayed,
      };
    });
  }
}
