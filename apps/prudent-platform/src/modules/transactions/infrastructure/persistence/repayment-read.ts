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
};

/** The repayment ledger of one transaction, oldest first, in its wire shape. */
export async function readRepayments(tx: Tx, transactionId: string): Promise<Repayment[]> {
  const rows = await tx.$queryRaw<RepaymentRow[]>`
    SELECT r.id::text AS id, r.transaction_id::text AS "transactionId", r.amount_kobo::text AS amount,
           to_char(r.received_on, 'YYYY-MM-DD') AS "receivedOn", r.reference, t.currency,
           r.recorded_at AS "createdAt"
      FROM principal_repayments r JOIN transactions t ON t.id = r.transaction_id WHERE r.transaction_id = ${transactionId}::uuid ORDER BY r.recorded_at, r.id`;
  return rows.map((r) => ({
    id: r.id,
    transactionId: r.transactionId,
    amount: r.amount,
    currency: r.currency,
    receivedOn: r.receivedOn,
    reference: r.reference,
    createdAt: iso(r.createdAt)!,
  }));
}
