import { Inject, Injectable } from '@nestjs/common';
import type { AmendTransactionResponse } from '@ark-prudent/contracts';
import type { IUseCase } from '../../../../../../application/ports/use-case.interface';
import { AuditTrailService } from '../../../../../audit/application/audit-trail.service';
import { MembershipService } from '../../../../../organizations/application/membership.service';
import { requirePrudentOperator } from '../../../../../organizations/domain/membership';
import { type ITransactionRepository, TRANSACTION_REPOSITORY } from '../../../../domain/repositories';
import { TransactionId } from '../../../../domain/value-objects';
import { readAmendments } from '../../../../infrastructure/persistence/amendment-read';
import { readTransactions, toTransactionWire } from '../../../../infrastructure/persistence/transaction-read';
import { transactionNotFound } from '../../../transaction-access';
import { AmendTransactionCommand } from './amend-transaction.command';

/**
 * Correct or amend a transaction's terms (assessment §3A "manage transaction records"; ADR-031).
 * The transaction is loaded whole under its row lock with everything a change must not
 * contradict; the aggregate decides, and the new terms are written with the record of what
 * changed, in one database transaction. Alerts already raised keep the threshold and volume they
 * were raised against, so a change of terms never rewrites history.
 */
@Injectable()
export class AmendTransactionHandler implements IUseCase<AmendTransactionCommand, AmendTransactionResponse> {
  constructor(
    private readonly membership: MembershipService,
    private readonly audit: AuditTrailService,
    @Inject(TRANSACTION_REPOSITORY) private readonly repository: ITransactionRepository,
  ) {}

  execute({ actor, transactionId, input }: AmendTransactionCommand): Promise<AmendTransactionResponse> {
    return this.membership.asMember(actor, async (tx, { member, scope }) => {
      requirePrudentOperator(member);
      const id = TransactionId.fromString(transactionId);
      const transaction = await this.repository.findVisibleForUpdate(member, id, tx);
      if (!transaction) throw transactionNotFound();
      const context = await this.repository.findAmendmentContext(id, tx);
      const amendment = transaction.amend(input, context, member.userId);
      await this.repository.saveInTransaction(transaction, tx);
      await this.audit.recordEvents(tx, scope, transaction);
      const [view] = await readTransactions(tx, member, transactionId);
      const [recorded] = await readAmendments(tx, transactionId, amendment.id.value);
      return { transaction: toTransactionWire(view!), amendment: recorded! };
    });
  }
}
