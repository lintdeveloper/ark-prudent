import { randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import type { ActorContext } from '@ark-prudent/auth';
import { ProblemCode, type RecordRepaymentRequest, type Repayment } from '@ark-prudent/contracts';
import type { Tx } from '@ark-prudent/database';
import { ProblemException } from '../../infrastructure/problem-details.filter';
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
  recordedAt: Date | string;
};

const toWire = (r: RepaymentRow): Repayment => ({
  id: r.id,
  transactionId: r.transactionId,
  amountKobo: r.amount,
  receivedOn: r.receivedOn,
  reference: r.reference,
  recordedAt: iso(r.recordedAt)!,
});

export type RecordResult = { repayment: Repayment; replayed: boolean; outstandingPrincipalKobo: string };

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
   * (`replayed: true`) instead of recording the money twice; with different data it is a conflict.
   */
  record(actor: ActorContext, transactionId: string, input: RecordRepaymentRequest): Promise<RecordResult> {
    const amount = BigInt(input.amountKobo);
    return this.membership.asMember(actor, async (tx, { member, scope }) => {
      assertPrudentOperator(member);
      const locked = await tx.$queryRaw<{ capital: string }[]>`
        SELECT t.capital_deployed_kobo::text AS capital FROM transactions t
         WHERE t.id = ${transactionId}::uuid AND ${visibleTransactions(member)}
           FOR UPDATE`;
      if (locked.length === 0) throw notFound();
      const capital = BigInt(locked[0]!.capital);

      const existing = (await this.rows(tx, transactionId)).find((r) => r.reference === input.reference);
      if (existing) {
        if (BigInt(existing.amount) !== amount || existing.receivedOn !== input.receivedOn)
          throw new ProblemException(
            409,
            ProblemCode.ReferenceTaken,
            'Repayment reference already used',
            `Reference ${input.reference} is recorded with a different amount or date`,
          );
        return {
          repayment: toWire(existing),
          replayed: true,
          outstandingPrincipalKobo: await this.outstanding(tx, transactionId, capital),
        };
      }

      const [sum] = await tx.$queryRaw<{ repaid: string }[]>`
        SELECT COALESCE(SUM(amount_kobo), 0)::text AS repaid FROM principal_repayments WHERE transaction_id = ${transactionId}::uuid`;
      const outstandingBefore = outstandingPrincipal({
        capitalDeployedKobo: capital,
        principalRepaidKobo: BigInt(sum!.repaid),
      });
      if (amount > outstandingBefore)
        throw new ProblemException(
          422,
          ProblemCode.RepaymentExceedsOutstanding,
          'Repayment exceeds outstanding principal',
          `Outstanding principal is ${outstandingBefore} kobo; the repayment is ${amount} kobo`,
        );

      const id = randomUUID();
      await tx.$executeRaw`
        INSERT INTO principal_repayments (id, tenant_id, transaction_id, amount_kobo, received_on, reference, recorded_by_user_id)
        VALUES (${id}::uuid, ${scope.tenantId}::uuid, ${transactionId}::uuid, ${amount}, ${input.receivedOn}::date,
                ${input.reference}, ${member.userId}::uuid)`;
      const outstandingAfter = outstandingBefore - amount;
      await this.audit.record(tx, scope, 'repayment.recorded', {
        repaymentId: id,
        transactionId,
        amountKobo: input.amountKobo,
        receivedOn: input.receivedOn,
        reference: input.reference,
        outstandingPrincipalKobo: outstandingAfter.toString(),
        byUserId: member.userId,
      });
      const recorded = (await this.rows(tx, transactionId)).find((r) => r.id === id)!;
      return {
        repayment: toWire(recorded),
        replayed: false,
        outstandingPrincipalKobo: outstandingAfter.toString(),
      };
    });
  }

  private rows(tx: Tx, transactionId: string) {
    return tx.$queryRaw<RepaymentRow[]>`
      SELECT id::text AS id, transaction_id::text AS "transactionId", amount_kobo::text AS amount,
             to_char(received_on, 'YYYY-MM-DD') AS "receivedOn", reference, recorded_at AS "recordedAt"
        FROM principal_repayments WHERE transaction_id = ${transactionId}::uuid ORDER BY recorded_at, id`;
  }

  private async outstanding(tx: Tx, transactionId: string, capital: bigint): Promise<string> {
    const [sum] = await tx.$queryRaw<{ repaid: string }[]>`
      SELECT COALESCE(SUM(amount_kobo), 0)::text AS repaid FROM principal_repayments WHERE transaction_id = ${transactionId}::uuid`;
    return outstandingPrincipal({
      capitalDeployedKobo: capital,
      principalRepaidKobo: BigInt(sum!.repaid),
    }).toString();
  }
}
