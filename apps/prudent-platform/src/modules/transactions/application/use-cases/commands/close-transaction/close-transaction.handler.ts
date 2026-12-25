import { Inject, Injectable } from '@nestjs/common';
import type { Transaction } from '@ark-prudent/contracts';
import type { IUseCase } from '../../../../../../application/ports/use-case.interface';
import { AuditTrailService } from '../../../../../audit/application/audit-trail.service';
import { MembershipService } from '../../../../../organizations/application/membership.service';
import { requirePrudentAdmin } from '../../../../../organizations/domain/membership';
import { type ITransactionRepository, TRANSACTION_REPOSITORY } from '../../../../domain/repositories';
import { TransactionId } from '../../../../domain/value-objects';
import { readTransactions, toTransactionWire } from '../../../../infrastructure/persistence/transaction-read';
import { transactionNotFound } from '../../../transaction-access';
import { CloseTransactionCommand } from './close-transaction.command';

/**
 * Close a transaction (ADR-033), for a Prudent administrator.
 *
 * One database transaction, in a fixed lock order: the transaction row (FOR UPDATE, with its whole
 * repayment ledger), then its access grant. A repayment takes the same row lock first, so a
 * repayment and a closure on one transaction are decided one after the other: the closure either
 * sees the repayment or the repayment sees the closure. The aggregate decides from the ledger it
 * loaded under the lock; the closure, the grant's ending and both audit entries commit together or
 * not at all, and the database guards refuse any of it again for any other writer.
 */
@Injectable()
export class CloseTransactionHandler implements IUseCase<CloseTransactionCommand, Transaction> {
  constructor(
    private readonly membership: MembershipService,
    private readonly audit: AuditTrailService,
    @Inject(TRANSACTION_REPOSITORY) private readonly repository: ITransactionRepository,
  ) {}

  execute({ actor, transactionId, input }: CloseTransactionCommand): Promise<Transaction> {
    return this.membership.asMember(actor, async (tx, { member, scope }) => {
      requirePrudentAdmin(member);
      const id = TransactionId.fromString(transactionId);
      const transaction = await this.repository.findVisibleForUpdate(member, id, tx);
      if (!transaction) throw transactionNotFound();
      const context = await this.repository.findClosureContext(id, tx);
      transaction.close({ reason: input.reason, byUserId: member.userId }, context);
      await this.repository.saveInTransaction(transaction, tx);
      await this.audit.recordEvents(tx, scope, transaction);
      const [view] = await readTransactions(tx, member, transactionId);
      return toTransactionWire(view!);
    });
  }
}
