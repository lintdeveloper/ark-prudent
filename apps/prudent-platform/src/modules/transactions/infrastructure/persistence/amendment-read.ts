import type { TransactionAmendment } from '@ark-prudent/contracts';
import { Prisma, type Tx } from '@ark-prudent/database';

/** A transaction's corrections and amendments, oldest first. Visibility is the caller's to check. */
export async function readAmendments(
  tx: Tx,
  transactionId: string,
  id?: string,
): Promise<TransactionAmendment[]> {
  const rows = await tx.$queryRaw<
    (Omit<TransactionAmendment, 'madeBy' | 'madeAt'> & {
      madeById: string;
      madeByName: string;
      madeAt: Date;
    })[]
  >`
    SELECT a.id::text AS id, a.sequence, a.kind, a.reason, a.amendment_reference AS "amendmentReference",
           to_char(a.effective_date, 'YYYY-MM-DD') AS "effectiveDate", a.changes,
           u.id::text AS "madeById", u.display_name AS "madeByName", a.made_at AS "madeAt"
      FROM transaction_amendments a JOIN users u ON u.id = a.made_by_user_id
     WHERE a.transaction_id = ${transactionId}::uuid ${id ? Prisma.sql`AND a.id = ${id}::uuid` : Prisma.empty}
     ORDER BY a.sequence`;
  return rows.map(({ madeById, madeByName, madeAt, ...r }) => ({
    ...r,
    madeBy: { id: madeById, name: madeByName },
    madeAt: madeAt.toISOString(),
  }));
}
