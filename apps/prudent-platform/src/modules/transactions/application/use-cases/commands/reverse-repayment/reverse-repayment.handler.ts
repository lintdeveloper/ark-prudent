import { Inject, Injectable } from '@nestjs/common';
import type { IUseCase } from '../../../../../../application/ports/use-case.interface';
import { AuditTrailService } from '../../../../../audit/application/audit-trail.service';
import { MembershipService } from '../../../../../organizations/application/membership.service';
import { requirePrudentAdmin } from '../../../../../organizations/domain/membership';
import { type ITransactionRepository, TRANSACTION_REPOSITORY } from '../../../../domain/repositories';
import { TransactionId } from '../../../../domain/value-objects';
import { readRepayments } from '../../../../infrastructure/persistence/repayment-read';
import { transactionNotFound } from '../../../transaction-access';
import { ReverseRepaymentCommand, type ReverseRepaymentResult } from './reverse-repayment.command';

/**
 * Reverse a repayment recorded in error (ADR-034), for a Prudent administrator.
 *
 * Same lock order as recording a repayment and closing: the transaction row FOR UPDATE, with its
 * whole ledger, so a reversal is decided one after the other with any repayment, reversal or
 * closure on the same transaction. The aggregate applies the rules; the compensating entry and
 * its audit entry commit together. `principal_repayments_within_principal` and the unique index
 * `principal_repayments_reversed_once` refuse the same mistakes for any other writer.
 */
@Injectable()
export class ReverseRepaymentHandler implements IUseCase<ReverseRepaymentCommand, ReverseRepaymentResult> {
  constructor(
    private readonly membership: MembershipService,
    private readonly audit: AuditTrailService,
    @Inject(TRANSACTION_REPOSITORY) private readonly repository: ITransactionRepository,
  ) {}

  execute({
    actor,
    transactionId,
    repaymentId,
    input,
  }: ReverseRepaymentCommand): Promise<ReverseRepaymentResult> {
    return this.membership.asMember(actor, async (tx, { member, scope }) => {
      requirePrudentAdmin(member);
      const transaction = await this.repository.findVisibleForUpdate(
        member,
        TransactionId.fromString(transactionId),
        tx,
      );
      if (!transaction) throw transactionNotFound();
      const { reversal, replayed } = transaction.reverseRepayment({
        repaymentId,
        reference: input.reference,
        reason: input.reason,
        on: new Date().toISOString().slice(0, 10),
        byUserId: member.userId,
      });
      if (!replayed) {
        await this.repository.saveInTransaction(transaction, tx);
        await this.audit.recordEvents(tx, scope, transaction);
      }
      const row = (await readRepayments(tx, transactionId)).find((r) => r.id === reversal.id.value)!;
      return {
        reversal: {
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
