import { randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import type { ActorContext } from '@ark-prudent/auth';
import type { RecordRepaymentRequest, RecordedRepayment, Repayment } from '@ark-prudent/contracts';
import type { Tx } from '@ark-prudent/database';
import { ApiException } from '../../infrastructure/api-exception';
import { AuditTrailService } from '../audit/audit-trail.service';
import { MembershipService } from '../organizations/membership.service';
import { outstandingPrincipal } from './exposure';
import { iso, readTransactions } from './transaction-read';
import { assertPrudentOperator, notFound } from './transactions.service';
import { visibleTransactions } from './visibility';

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
  ) {}

  list(actor: ActorContext, transactionId: string): Promise<Repayment[]> {
    return this.membership.asMember(actor, async (tx, { member }) => {
      if ((await readTransactions(tx, member, transactionId)).length === 0) throw notFound();
      return (await this.rows(tx, transactionId)).map(toWire);
    });
  }

  /**
   * Record a repayment. The transaction row is locked FOR UPDATE first, so concurrent repayments on
   * one transaction are serialised: each sees every earlier one before checking the balance. The
   * database trigger `principal_repayments_within_principal` enforces the same rule for any writer.
   *
   * Re-sending the same `reference` with the same amount and date returns the original entry
   * (reported as `Idempotent-Replayed: true`) instead of recording the money twice; with different data it is a conflict.
   */
  record(actor: ActorContext, transactionId: string, input: RecordRepaymentRequest): Promise<RecordResult> {
    const amount = BigInt(input.amount);
    return this.membership.asMember(actor, async (tx, { member, scope }) => {
      assertPrudentOperator(member);
      const locked = await tx.$queryRaw<{ capital: string; reference: string; currency: string }[]>`
        SELECT t.capital_deployed_kobo::text AS capital, t.reference, t.currency FROM transactions t
         WHERE t.id = ${transactionId}::uuid AND ${visibleTransactions(member)}
           FOR UPDATE`;
      if (locked.length === 0) throw notFound();
      const txn = locked[0]!;
      const capital = BigInt(txn.capital);
      const result = (repayment: Repayment, outstanding: string, replayed: boolean): RecordResult => ({
        recorded: {
          ...repayment,
          transaction: {
            id: transactionId,
            reference: txn.reference,
            outstandingPrincipal: outstanding,
            currency: txn.currency,
          },
        },
        replayed,
      });

      const existing = (await this.rows(tx, transactionId)).find((r) => r.reference === input.reference);
      if (existing) {
        if (BigInt(existing.amount) !== amount || existing.receivedOn !== input.receivedOn)
          throw new ApiException('reference_taken', {
            message: `Reference ${input.reference} is already recorded with a different amount or date.`,
            fields: [
              { field: 'reference', code: 'invalid_value', message: 'This reference is already used.' },
            ],
          });
        return result(toWire(existing), await this.outstanding(tx, transactionId, capital), true);
      }

      const [sum] = await tx.$queryRaw<{ repaid: string }[]>`
        SELECT COALESCE(SUM(amount_kobo), 0)::text AS repaid FROM principal_repayments WHERE transaction_id = ${transactionId}::uuid`;
      const outstandingBefore = outstandingPrincipal({
        capitalDeployed: capital,
        principalRepaid: BigInt(sum!.repaid),
      });
      if (amount > outstandingBefore)
        throw new ApiException('repayment_exceeds_outstanding', {
          message: 'The repayment is more than the outstanding principal.',
          fields: [{ field: 'amount', code: 'too_big', message: 'More than the outstanding principal.' }],
          meta: { outstandingPrincipal: outstandingBefore.toString(), currency: txn.currency },
        });

      const id = randomUUID();
      await tx.$executeRaw`
        INSERT INTO principal_repayments (id, tenant_id, transaction_id, amount_kobo, received_on, reference, recorded_by_user_id)
        VALUES (${id}::uuid, ${scope.tenantId}::uuid, ${transactionId}::uuid, ${amount}, ${input.receivedOn}::date,
                ${input.reference}, ${member.userId}::uuid)`;
      const outstandingAfter = outstandingBefore - amount;
      await this.audit.record(tx, scope, 'repayment.recorded', {
        repaymentId: id,
        transactionId,
        amount: input.amount,
        receivedOn: input.receivedOn,
        reference: input.reference,
        outstandingPrincipal: outstandingAfter.toString(),
        byUserId: member.userId,
      });
      const recorded = (await this.rows(tx, transactionId)).find((r) => r.id === id)!;
      return result(toWire(recorded), outstandingAfter.toString(), false);
    });
  }

  private rows(tx: Tx, transactionId: string) {
    return tx.$queryRaw<RepaymentRow[]>`
      SELECT r.id::text AS id, r.transaction_id::text AS "transactionId", r.amount_kobo::text AS amount,
             to_char(r.received_on, 'YYYY-MM-DD') AS "receivedOn", r.reference, t.currency,
             r.recorded_at AS "createdAt"
        FROM principal_repayments r JOIN transactions t ON t.id = r.transaction_id WHERE r.transaction_id = ${transactionId}::uuid ORDER BY r.recorded_at, r.id`;
  }

  private async outstanding(tx: Tx, transactionId: string, capital: bigint): Promise<string> {
    const [sum] = await tx.$queryRaw<{ repaid: string }[]>`
      SELECT COALESCE(SUM(amount_kobo), 0)::text AS repaid FROM principal_repayments WHERE transaction_id = ${transactionId}::uuid`;
    return outstandingPrincipal({
      capitalDeployed: capital,
      principalRepaid: BigInt(sum!.repaid),
    }).toString();
  }
}
