import type { Repayment } from '@ark-prudent/contracts';
import type { Tx } from '@ark-prudent/database';
import { iso } from './transaction-read';

type RepaymentRow = {
  id: string;
  transactionId: string;
  amount: string;
  receivedOn: string;
  reference: string;
  currency: string;
  createdAt: Date | string;
  reversesId: string | null;
  reason: string | null;
  reversalId: string | null;
  reversalReference: string | null;
};

/**
 * The repayment ledger of one transaction, oldest first, in its wire shape: repayments and the
 * reversals that undo them (ADR-034), each amount positive with its `kind`.
 */
export async function readRepayments(tx: Tx, transactionId: string): Promise<Repayment[]> {
  const rows = await tx.$queryRaw<RepaymentRow[]>`
    SELECT r.id::text AS id, r.transaction_id::text AS "transactionId", abs(r.amount_kobo)::text AS amount,
           to_char(r.received_on, 'YYYY-MM-DD') AS "receivedOn", r.reference, t.currency,
           r.recorded_at AS "createdAt", r.reverses_repayment_id::text AS "reversesId", r.reversal_reason AS reason,
           v.id::text AS "reversalId", v.reference AS "reversalReference"
      FROM principal_repayments r JOIN transactions t ON t.id = r.transaction_id
      LEFT JOIN principal_repayments v ON v.reverses_repayment_id = r.id
     WHERE r.transaction_id = ${transactionId}::uuid ORDER BY r.recorded_at, r.id`;
  return rows.map((r) => ({
    id: r.id,
    transactionId: r.transactionId,
    amount: r.amount,
    currency: r.currency,
    receivedOn: r.receivedOn,
    reference: r.reference,
    kind: r.reversesId === null ? ('repayment' as const) : ('reversal' as const),
    reverses: r.reversesId === null ? null : { repaymentId: r.reversesId, reason: r.reason! },
    reversedBy: r.reversalId === null ? null : { reversalId: r.reversalId, reference: r.reversalReference! },
    createdAt: iso(r.createdAt)!,
  }));
}
