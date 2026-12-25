import { Inject, Injectable } from '@nestjs/common';
import type { ActorContext } from '@ark-prudent/auth';
import type { RecordRepaymentRequest, RecordedRepayment, Repayment } from '@ark-prudent/contracts';
import type { Tx } from '@ark-prudent/database';
import { AuditTrailService } from '../audit/audit-trail.service';
import { requirePrudentOperator } from '../organizations/domain/membership';
import { MembershipService } from '../organizations/application/membership.service';
import { type ITransactionRepository, TRANSACTION_REPOSITORY } from './domain/repositories';
import { TransactionId } from './domain/value-objects';
import { iso, readTransactions } from './infrastructure/persistence/transaction-read';
import { notFound } from './transactions.service';

type RepaymentRow = {
  id: string;
  transactionId: string;
  amount: string;
  receivedOn: string;
  reference: string;
  currency: string;
  createdAt: Date | string;
};

const toWire = (r: RepaymentRow): Repayment => ({
  id: r.id,
  transactionId: r.transactionId,
  amount: r.amount,
  currency: r.currency,
  receivedOn: r.receivedOn,
  reference: r.reference,
  createdAt: iso(r.createdAt)!,
});

/** `replayed` becomes the `Idempotent-Replayed` header; it is not part of the body. */
export type RecordResult = { recorded: RecordedRepayment; replayed: boolean };

/**
 * Principal repayments: an append-only ledger. Outstanding principal is always deployed minus the
 * ledger's sum; nothing stores a running balance that could drift from it.
 */
@Injectable()
export class RepaymentsService {
  constructor(
    private readonly membership: MembershipService,
    private readonly audit: AuditTrailService,
    @Inject(TRANSACTION_REPOSITORY) private readonly repository: ITransactionRepository,
  ) {}

  list(actor: ActorContext, transactionId: string): Promise<Repayment[]> {
    return this.membership.asMember(actor, async (tx, { member }) => {
      if ((await readTransactions(tx, member, transactionId)).length === 0) throw notFound();
      return (await this.rows(tx, transactionId)).map(toWire);
    });
  }

  /**
   * Record a repayment. The Transaction aggregate is loaded with its whole ledger under the
   * transaction row's lock, so concurrent repayments on one transaction are decided one after another,
   * each seeing every earlier one. The aggregate applies the rules (replay by reference, conflict on a
   * changed reference, never beyond the outstanding principal); the trigger
   * `principal_repayments_within_principal` enforces the last one again for any writer.
   */
  record(actor: ActorContext, transactionId: string, input: RecordRepaymentRequest): Promise<RecordResult> {
    return this.membership.asMember(actor, async (tx, { member, scope }) => {
      requirePrudentOperator(member);
      const transaction = await this.repository.findVisibleForUpdate(
        member,
        TransactionId.fromString(transactionId),
        tx,
      );
      if (!transaction) throw notFound();
      const { repayment, replayed } = transaction.recordRepayment({
        reference: input.reference,
        amount: input.amount,
        receivedOn: input.receivedOn,
        byUserId: member.userId,
      });
      if (!replayed) {
        await this.repository.saveInTransaction(transaction, tx);
        // The aggregate's events are the audit entries, written in the same database transaction.
        for (const event of transaction.pullDomainEvents())
          await this.audit.record(tx, scope, event.getEventName(), event.payload as Record<string, unknown>);
      }
      const outstanding = transaction.outstandingPrincipal.toString();
      const row = (await this.rows(tx, transactionId)).find((r) => r.id === repayment.id.value)!;
      return {
        recorded: {
          ...toWire(row),
          transaction: {
            id: transaction.id.value,
            reference: transaction.reference,
            outstandingPrincipal: outstanding,
            currency: transaction.currency,
          },
        },
        replayed,
      };
    });
  }

  private rows(tx: Tx, transactionId: string) {
    return tx.$queryRaw<RepaymentRow[]>`
      SELECT r.id::text AS id, r.transaction_id::text AS "transactionId", r.amount_kobo::text AS amount,
             to_char(r.received_on, 'YYYY-MM-DD') AS "receivedOn", r.reference, t.currency,
             r.recorded_at AS "createdAt"
        FROM principal_repayments r JOIN transactions t ON t.id = r.transaction_id WHERE r.transaction_id = ${transactionId}::uuid ORDER BY r.recorded_at, r.id`;
  }
}
