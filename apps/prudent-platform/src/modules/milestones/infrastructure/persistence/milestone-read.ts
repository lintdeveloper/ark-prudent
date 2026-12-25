import type { MilestoneKind } from '@ark-prudent/contracts';
import { Prisma, type Tx } from '@ark-prudent/database';
import type { Member } from '../../../organizations/domain/membership';
import { CURRENT_VERIFIED_ORDER } from '../../../transactions/infrastructure/persistence/transaction-read';
import { visibleTransactions } from '../../../transactions/infrastructure/persistence/visibility';
import type { VerifiedFacts } from '../../domain/model';

export type MilestoneRow = {
  id: string;
  transactionId: string;
  transactionReference: string;
  unit: string;
  currency: string;
  kind: MilestoneKind;
  title: string;
  description: string | null;
  dueDate: string;
  targetVolume: string | null;
  targetAmount: string | null;
  status: 'open' | 'achieved' | 'cancelled';
  createdById: string;
  createdByName: string;
  createdAt: Date;
  updatedAt: Date;
  confirmedById: string | null;
  confirmedByName: string | null;
  achievedAt: Date | null;
  achievementNote: string | null;
  confirmedReportId: string | null;
  confirmedReportReference: string | null;
  confirmedReportRevision: number | null;
  confirmedReportPeriodEnd: string | null;
  confirmedReportPublishedAt: Date | null;
  cancelledById: string | null;
  cancelledByName: string | null;
  cancelledAt: Date | null;
  cancelReason: string | null;
};

/** Milestones on transactions the member can see, by due date. Scoped in SQL, then by RLS. */
export async function readMilestones(
  tx: Tx,
  member: Member,
  filter: { id?: string; transactionId?: string; kind?: MilestoneKind },
): Promise<MilestoneRow[]> {
  const byId = filter.id ? Prisma.sql`AND ms.id = ${filter.id}::uuid` : Prisma.empty;
  const byTx = filter.transactionId
    ? Prisma.sql`AND ms.transaction_id = ${filter.transactionId}::uuid`
    : Prisma.empty;
  const byKind = filter.kind ? Prisma.sql`AND ms.kind = ${filter.kind}` : Prisma.empty;
  return tx.$queryRaw<MilestoneRow[]>`
    SELECT ms.id::text AS id, t.id::text AS "transactionId", t.reference AS "transactionReference", t.unit, t.currency,
           ms.kind, ms.title, ms.description, to_char(ms.due_date, 'YYYY-MM-DD') AS "dueDate",
           trim_scale(ms.target_volume)::text AS "targetVolume", ms.target_amount_kobo::text AS "targetAmount",
           ms.status, cu.id::text AS "createdById", cu.display_name AS "createdByName",
           ms.created_at AS "createdAt", ms.updated_at AS "updatedAt",
           au.id::text AS "confirmedById", au.display_name AS "confirmedByName", ms.achieved_at AS "achievedAt",
           ms.achievement_note AS "achievementNote",
           r.id::text AS "confirmedReportId", r.reference AS "confirmedReportReference",
           r.revision AS "confirmedReportRevision", to_char(r.period_end, 'YYYY-MM-DD') AS "confirmedReportPeriodEnd",
           r.published_at AS "confirmedReportPublishedAt",
           xu.id::text AS "cancelledById", xu.display_name AS "cancelledByName", ms.cancelled_at AS "cancelledAt",
           ms.cancel_reason AS "cancelReason"
      FROM milestones ms
      JOIN transactions t ON t.id = ms.transaction_id
      JOIN users cu ON cu.id = ms.created_by_user_id
      LEFT JOIN users au ON au.id = ms.achieved_by_user_id
      LEFT JOIN users xu ON xu.id = ms.cancelled_by_user_id
      LEFT JOIN monitoring_reports r ON r.id = ms.achieved_by_report_id
     WHERE ${visibleTransactions(member)} ${byId} ${byTx} ${byKind}
     ORDER BY ms.due_date, ms.created_at, ms.id`;
}

/**
 * The verified record for each transaction: its current verified report (latest period, the same
 * one the verified metrics use, ADR-027) and its repayment ledger. Published reports only (A3).
 */
export async function readVerifiedFacts(
  tx: Tx,
  transactionIds: string[],
): Promise<Map<string, VerifiedFacts>> {
  const facts = new Map<string, VerifiedFacts>(
    transactionIds.map((id) => [id, { report: null, repayments: [] }]),
  );
  if (transactionIds.length === 0) return facts;
  const ids = Prisma.join(transactionIds.map((id) => Prisma.sql`${id}::uuid`));
  const reports = await tx.$queryRaw<
    {
      transactionId: string;
      id: string;
      reference: string;
      revision: number;
      volume: string;
      periodEnd: string;
      publishedAt: Date;
    }[]
  >`
    SELECT DISTINCT ON (m.transaction_id) m.transaction_id::text AS "transactionId", m.id::text AS id, m.reference,
           m.revision, trim_scale(m.verified_volume)::text AS volume, to_char(m.period_end, 'YYYY-MM-DD') AS "periodEnd",
           m.published_at AS "publishedAt"
      FROM monitoring_reports m
     WHERE m.transaction_id IN (${ids}) AND m.status = 'published' AND m.verified_volume IS NOT NULL
     ORDER BY m.transaction_id, ${CURRENT_VERIFIED_ORDER}`;
  for (const r of reports)
    facts.get(r.transactionId)!.report = { ...r, publishedAt: r.publishedAt.toISOString() };
  const repayments = await tx.$queryRaw<
    { transactionId: string; id: string; amount: string; receivedOn: string }[]
  >`
    SELECT r.transaction_id::text AS "transactionId", r.id::text AS id, r.amount_kobo::text AS amount,
           to_char(r.received_on, 'YYYY-MM-DD') AS "receivedOn"
      FROM principal_repayments r
     WHERE r.transaction_id IN (${ids})
       -- A reversed repayment never happened (ADR-034): it and its reversal are left out, so a
       -- repayment that once crossed a target and was then reversed does not meet it.
       AND r.reverses_repayment_id IS NULL
       AND NOT EXISTS (SELECT 1 FROM principal_repayments v WHERE v.reverses_repayment_id = r.id)
     ORDER BY r.received_on, r.recorded_at, r.id`;
  for (const p of repayments)
    facts
      .get(p.transactionId)!
      .repayments.push({ id: p.id, amount: BigInt(p.amount), receivedOn: p.receivedOn });
  return facts;
}

/** A report cited to confirm an activity: on which transaction, and whether it is published. */
export async function findReportForConfirmation(
  tx: Tx,
  reportId: string,
): Promise<{ id: string; transactionId: string; status: string } | undefined> {
  const [row] = await tx.$queryRaw<{ id: string; transactionId: string; status: string }[]>`
    SELECT id::text AS id, transaction_id::text AS "transactionId", status
      FROM monitoring_reports WHERE id = ${reportId}::uuid`;
  return row;
}
