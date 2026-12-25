import type { AlertObservation, AlertStatus, Recommendation, RiskAlert } from '@ark-prudent/contracts';
import { Prisma, type Tx } from '@ark-prudent/database';
import type { Member } from '../../../organizations/domain/membership';
import { iso } from '../../../transactions/infrastructure/persistence/transaction-read';
import { visibleTransactions } from '../../../transactions/infrastructure/persistence/visibility';

type AlertRow = {
  id: string;
  transactionId: string;
  transactionReference: string;
  unit: string;
  rule: RiskAlert['rule'];
  status: AlertStatus;
  severity: RiskAlert['severity'];
  thresholdBps: number;
  raisedAt: Date;
  ackById: string | null;
  ackByName: string | null;
  ackAt: Date | null;
  ackNote: string | null;
  clearedAt: Date | null;
  clearedReportId: string | null;
  clearedReference: string | null;
  clearedRevision: number | null;
  resolvedById: string | null;
  resolvedByName: string | null;
  resolvedAt: Date | null;
  resolutionReason: string | null;
  updatedAt: Date;
};

/** Alerts the member may see: Prudent the whole book, others those on transactions they can see. */
export async function readAlerts(
  tx: Tx,
  member: Member,
  filter: { id?: string; transactionId?: string; status?: AlertStatus },
): Promise<RiskAlert[]> {
  const where = [visibleTransactions(member)];
  if (filter.id) where.push(Prisma.sql`a.id = ${filter.id}::uuid`);
  if (filter.transactionId) where.push(Prisma.sql`a.transaction_id = ${filter.transactionId}::uuid`);
  if (filter.status) where.push(Prisma.sql`a.status = ${filter.status}`);
  const rows = await tx.$queryRaw<AlertRow[]>`
    SELECT a.id::text AS id, a.transaction_id::text AS "transactionId", t.reference AS "transactionReference", t.unit,
           a.rule, a.status, a.severity, a.threshold_bps AS "thresholdBps", a.raised_at AS "raisedAt",
           ak.id::text AS "ackById", ak.display_name AS "ackByName", a.acknowledged_at AS "ackAt",
           a.acknowledged_note AS "ackNote",
           a.cleared_at AS "clearedAt", cr.id::text AS "clearedReportId", cr.reference AS "clearedReference",
           cr.revision AS "clearedRevision",
           rv.id::text AS "resolvedById", rv.display_name AS "resolvedByName", a.resolved_at AS "resolvedAt",
           a.resolution_reason AS "resolutionReason", a.updated_at AS "updatedAt"
      FROM risk_alerts a
      JOIN transactions t ON t.id = a.transaction_id
      LEFT JOIN users ak ON ak.id = a.acknowledged_by_user_id
      LEFT JOIN users rv ON rv.id = a.resolved_by_user_id
      LEFT JOIN monitoring_reports cr ON cr.id = a.cleared_by_report_id
     WHERE ${Prisma.join(where, ' AND ')}
     ORDER BY a.raised_at DESC, a.id DESC`;
  if (rows.length === 0) return [];

  const observations = await tx.$queryRaw<
    (Omit<AlertObservation, 'observedAt'> & { alertId: string; observedAt: Date })[]
  >`
    SELECT o.alert_id::text AS "alertId",
           json_build_object('id', r.id::text, 'reference', r.reference, 'revision', r.revision) AS report,
           o.expected_volume::text AS "expectedVolume", o.verified_volume::text AS "verifiedVolume",
           o.deviation_bps AS "deviationBps", o.threshold_bps AS "thresholdBps", o.severity, o.observed_at AS "observedAt"
      FROM risk_alert_observations o JOIN monitoring_reports r ON r.id = o.report_id
     WHERE o.alert_id = ANY(${rows.map((r) => r.id)}::uuid[])
     ORDER BY o.observed_at, o.id`;

  return rows.map((a) => {
    const own = observations
      .filter((o) => o.alertId === a.id)
      .map(({ alertId: _a, observedAt, ...o }) => ({ ...o, observedAt: iso(observedAt)! }));
    return {
      id: a.id,
      transactionId: a.transactionId,
      transactionReference: a.transactionReference,
      rule: a.rule,
      status: a.status,
      severity: a.severity,
      thresholdBps: a.thresholdBps,
      unit: a.unit,
      latest: own[own.length - 1]!,
      observations: own,
      raisedAt: iso(a.raisedAt)!,
      acknowledged: a.ackById
        ? { by: { id: a.ackById, name: a.ackByName ?? '' }, at: iso(a.ackAt)!, note: a.ackNote }
        : null,
      cleared:
        a.clearedAt && a.clearedReportId
          ? {
              at: iso(a.clearedAt)!,
              report: { id: a.clearedReportId, reference: a.clearedReference!, revision: a.clearedRevision! },
            }
          : null,
      resolved: a.resolvedById
        ? {
            by: { id: a.resolvedById, name: a.resolvedByName ?? '' },
            at: iso(a.resolvedAt)!,
            reason: a.resolutionReason!,
          }
        : null,
      updatedAt: iso(a.updatedAt)!,
    };
  });
}

type RecommendationRow = Omit<Recommendation, 'createdBy' | 'createdAt' | 'investeeResponse' | 'closed'> & {
  createdById: string;
  createdByName: string;
  createdAt: Date;
  response: string | null;
  respondedById: string | null;
  respondedByName: string | null;
  respondedAt: Date | null;
  closedById: string | null;
  closedByName: string | null;
  closedAt: Date | null;
  closureNote: string | null;
};

/** Overdue is computed, never stored (GIAS 15.2): open and past its due date, in Lagos time. */
const OVERDUE = Prisma.sql`r.status = 'open' AND r.due_date IS NOT NULL
  AND r.due_date < (now() AT TIME ZONE 'Africa/Lagos')::date`;

export async function readRecommendations(
  tx: Tx,
  member: Member,
  filter: {
    id?: string;
    transactionId?: string;
    status?: Recommendation['status'];
    overdue?: boolean;
    responsibleParty?: Recommendation['responsibleParty'];
  },
): Promise<Recommendation[]> {
  const where = [visibleTransactions(member)];
  if (filter.id) where.push(Prisma.sql`r.id = ${filter.id}::uuid`);
  if (filter.transactionId) where.push(Prisma.sql`r.transaction_id = ${filter.transactionId}::uuid`);
  if (filter.status) where.push(Prisma.sql`r.status = ${filter.status}`);
  if (filter.responsibleParty) where.push(Prisma.sql`r.responsible_party = ${filter.responsibleParty}`);
  // The same definition of overdue as the column below, so the filter and the flag never disagree.
  if (filter.overdue !== undefined) where.push(Prisma.sql`(${OVERDUE}) = ${filter.overdue}`);
  const rows = await tx.$queryRaw<RecommendationRow[]>`
    SELECT r.id::text AS id, r.transaction_id::text AS "transactionId", r.alert_id::text AS "alertId",
           r.title, r.action, r.priority, r.responsible_party AS "responsibleParty",
           to_char(r.due_date, 'YYYY-MM-DD') AS "dueDate", r.status,
           (${OVERDUE}) AS overdue,
           cb.id::text AS "createdById", cb.display_name AS "createdByName", r.created_at AS "createdAt",
           r.investee_response AS response, rb.id::text AS "respondedById", rb.display_name AS "respondedByName",
           r.responded_at AS "respondedAt",
           xb.id::text AS "closedById", xb.display_name AS "closedByName", r.closed_at AS "closedAt",
           r.closure_note AS "closureNote"
      FROM recommendations r
      JOIN transactions t ON t.id = r.transaction_id
      JOIN users cb ON cb.id = r.created_by_user_id
      LEFT JOIN users rb ON rb.id = r.responded_by_user_id
      LEFT JOIN users xb ON xb.id = r.closed_by_user_id
     WHERE ${Prisma.join(where, ' AND ')}
     ORDER BY r.created_at DESC, r.id DESC`;
  return rows.map((r) => ({
    id: r.id,
    transactionId: r.transactionId,
    alertId: r.alertId,
    title: r.title,
    action: r.action,
    priority: r.priority,
    responsibleParty: r.responsibleParty,
    dueDate: r.dueDate,
    status: r.status,
    overdue: r.overdue,
    createdBy: { id: r.createdById, name: r.createdByName },
    createdAt: iso(r.createdAt)!,
    investeeResponse:
      r.response && r.respondedById
        ? {
            by: { id: r.respondedById, name: r.respondedByName ?? '' },
            at: iso(r.respondedAt)!,
            text: r.response,
          }
        : null,
    closed:
      r.closedById && r.closureNote
        ? { by: { id: r.closedById, name: r.closedByName ?? '' }, at: iso(r.closedAt)!, note: r.closureNote }
        : null,
  }));
}
