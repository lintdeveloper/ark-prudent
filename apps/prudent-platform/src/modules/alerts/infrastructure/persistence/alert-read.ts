import type { AlertObservation, AlertStatus, Recommendation, RiskAlert } from '@ark-prudent/contracts';
import { Prisma, type Tx } from '@ark-prudent/database';
import type { Member } from '../../../organizations/domain/membership';
import { todayUtc } from '../../../../application/clock';
import { iso } from '../../../transactions/infrastructure/persistence/transaction-read';
import { visibleTransactions } from '../../../transactions/infrastructure/persistence/visibility';
import { Keyset, type PageRequest } from '../../../../infrastructure/keyset';
import { Page } from '../../../../infrastructure/response-envelope';

type AlertRow = {
  id: string;
  transactionId: string;
  transactionReference: string;
  unit: string;
  rule: RiskAlert['rule'];
  status: AlertStatus;
  severity: RiskAlert['severity'];
  thresholdBps: number | null;
  title: string | null;
  detail: string | null;
  facts: Record<string, unknown> | null;
  milestoneId: string | null;
  raisedById: string | null;
  raisedByName: string | null;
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
type AlertFilter = { id?: string; transactionId?: string; status?: AlertStatus; rule?: RiskAlert['rule'] };

/** Newest first. Keyset paging seeks on the same key (ADR-035). */
const ALERT_ORDER = new Keyset(
  [
    { sql: Prisma.sql`a.raised_at`, kind: 'timestamptz' },
    { sql: Prisma.sql`a.id`, kind: 'uuid' },
  ],
  'desc',
);

export async function readAlerts(tx: Tx, member: Member, filter: AlertFilter): Promise<RiskAlert[]> {
  return toAlerts(tx, await queryAlerts(tx, member, filter));
}

/** One page of alerts, sought in SQL; observations are read for that page only. */
export async function readAlertPage(
  tx: Tx,
  member: Member,
  filter: AlertFilter,
  page: PageRequest,
): Promise<Page<RiskAlert>> {
  const { kept, nextCursor } = ALERT_ORDER.cut(await queryAlerts(tx, member, filter, page), page);
  return new Page(await toAlerts(tx, kept), { perPage: page.perPage, nextCursor });
}

async function queryAlerts(
  tx: Tx,
  member: Member,
  filter: AlertFilter,
  page?: PageRequest,
): Promise<(AlertRow & { pageKey: string[] })[]> {
  const where = [visibleTransactions(member)];
  if (filter.id) where.push(Prisma.sql`a.id = ${filter.id}::uuid`);
  if (filter.transactionId) where.push(Prisma.sql`a.transaction_id = ${filter.transactionId}::uuid`);
  if (filter.status) where.push(Prisma.sql`a.status = ${filter.status}`);
  if (filter.rule) where.push(Prisma.sql`a.rule = ${filter.rule}`);
  if (page) where.push(ALERT_ORDER.after(page));
  return tx.$queryRaw<(AlertRow & { pageKey: string[] })[]>`
    SELECT a.id::text AS id, a.transaction_id::text AS "transactionId", t.reference AS "transactionReference", t.unit,
           a.rule, a.status, a.severity, a.threshold_bps AS "thresholdBps", a.raised_at AS "raisedAt",
           ak.id::text AS "ackById", ak.display_name AS "ackByName", a.acknowledged_at AS "ackAt",
           a.acknowledged_note AS "ackNote",
           a.cleared_at AS "clearedAt", cr.id::text AS "clearedReportId", cr.reference AS "clearedReference",
           cr.revision AS "clearedRevision",
           rv.id::text AS "resolvedById", rv.display_name AS "resolvedByName", a.resolved_at AS "resolvedAt",
           a.resolution_reason AS "resolutionReason", a.updated_at AS "updatedAt",
           a.title, a.detail, a.facts, a.milestone_id::text AS "milestoneId",
           rb.id::text AS "raisedById", rb.display_name AS "raisedByName",
           ${ALERT_ORDER.select()}
      FROM risk_alerts a
      LEFT JOIN users rb ON rb.id = a.raised_by_user_id
      JOIN transactions t ON t.id = a.transaction_id
      LEFT JOIN users ak ON ak.id = a.acknowledged_by_user_id
      LEFT JOIN users rv ON rv.id = a.resolved_by_user_id
      LEFT JOIN monitoring_reports cr ON cr.id = a.cleared_by_report_id
     WHERE ${Prisma.join(where, ' AND ')}
     ORDER BY ${ALERT_ORDER.orderBy()}
     ${page ? ALERT_ORDER.limit(page) : Prisma.empty}`;
}

async function toAlerts(tx: Tx, rows: AlertRow[]): Promise<RiskAlert[]> {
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
      title: titleOf(a),
      detail: a.detail,
      status: a.status,
      severity: a.severity,
      thresholdBps: a.thresholdBps,
      unit: a.unit,
      latest: own.at(-1) ?? null,
      observations: own,
      market: a.rule === 'adverse_price' ? (a.facts as RiskAlert['market']) : null,
      milestone:
        a.rule === 'milestone_overdue'
          ? milestoneReading(a.facts, a.clearedAt ?? a.resolvedAt, todayUtc())
          : null,
      raisedBy: a.raisedById ? { id: a.raisedById, name: a.raisedByName ?? '' } : null,
      raisedAt: iso(a.raisedAt)!,
      acknowledged: a.ackById
        ? { by: { id: a.ackById, name: a.ackByName ?? '' }, at: iso(a.ackAt)!, note: a.ackNote }
        : null,
      cleared: a.clearedAt
        ? {
            at: iso(a.clearedAt)!,
            report: a.clearedReportId
              ? { id: a.clearedReportId, reference: a.clearedReference!, revision: a.clearedRevision! }
              : null,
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

/**
 * The milestone behind a milestone alert. Days overdue are counted at read time, from the due date
 * it breached against to the day the alert cleared or was resolved — or to today while it is
 * open — so the stored reading does not change, and record an event, daily; and a closed alert
 * stops counting (review fix).
 */
export function milestoneReading(
  facts: Record<string, unknown> | null,
  closedAt: Date | null,
  today: string,
): RiskAlert['milestone'] {
  const f = facts as { id: string; title: string; kind: string; dueDate: string };
  const until = closedAt ? closedAt.toISOString().slice(0, 10) : today;
  const days = Math.round((Date.parse(until) - Date.parse(f.dueDate)) / 86_400_000);
  return { id: f.id, title: f.title, kind: f.kind, dueDate: f.dueDate, daysOverdue: Math.max(days, 0) };
}

/** The line an alert is known by. Rules name themselves; a manual alert carries Prudent's own title. */
function titleOf(a: { rule: RiskAlert['rule']; title: string | null }): string {
  if (a.title) return a.title;
  return a.rule === 'procurement_shortfall' ? 'Procurement below expectation' : a.rule;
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

type RecommendationFilter = {
  id?: string;
  transactionId?: string;
  status?: Recommendation['status'];
  overdue?: boolean;
  responsibleParty?: Recommendation['responsibleParty'];
};

/** Newest first. Keyset paging seeks on the same key (ADR-035). */
const RECOMMENDATION_ORDER = new Keyset(
  [
    { sql: Prisma.sql`r.created_at`, kind: 'timestamptz' },
    { sql: Prisma.sql`r.id`, kind: 'uuid' },
  ],
  'desc',
);

export async function readRecommendations(
  tx: Tx,
  member: Member,
  filter: RecommendationFilter,
): Promise<Recommendation[]> {
  return (await queryRecommendations(tx, member, filter)).map(toRecommendation);
}

/** One page of recommendations, sought in SQL. */
export async function readRecommendationPage(
  tx: Tx,
  member: Member,
  filter: RecommendationFilter,
  page: PageRequest,
): Promise<Page<Recommendation>> {
  return RECOMMENDATION_ORDER.page(await queryRecommendations(tx, member, filter, page), page, (kept) =>
    kept.map(toRecommendation),
  );
}

async function queryRecommendations(
  tx: Tx,
  member: Member,
  filter: RecommendationFilter,
  page?: PageRequest,
): Promise<(RecommendationRow & { pageKey: string[] })[]> {
  const where = [visibleTransactions(member)];
  if (filter.id) where.push(Prisma.sql`r.id = ${filter.id}::uuid`);
  if (filter.transactionId) where.push(Prisma.sql`r.transaction_id = ${filter.transactionId}::uuid`);
  if (filter.status) where.push(Prisma.sql`r.status = ${filter.status}`);
  if (filter.responsibleParty) where.push(Prisma.sql`r.responsible_party = ${filter.responsibleParty}`);
  // The same definition of overdue as the column below, so the filter and the flag never disagree.
  if (filter.overdue !== undefined) where.push(Prisma.sql`(${OVERDUE}) = ${filter.overdue}`);
  if (page) where.push(RECOMMENDATION_ORDER.after(page));
  return tx.$queryRaw<(RecommendationRow & { pageKey: string[] })[]>`
    SELECT r.id::text AS id, r.transaction_id::text AS "transactionId", r.alert_id::text AS "alertId",
           r.title, r.action, r.priority, r.responsible_party AS "responsibleParty",
           to_char(r.due_date, 'YYYY-MM-DD') AS "dueDate", r.status,
           (${OVERDUE}) AS overdue,
           cb.id::text AS "createdById", cb.display_name AS "createdByName", r.created_at AS "createdAt",
           r.investee_response AS response, rb.id::text AS "respondedById", rb.display_name AS "respondedByName",
           r.responded_at AS "respondedAt",
           xb.id::text AS "closedById", xb.display_name AS "closedByName", r.closed_at AS "closedAt",
           r.closure_note AS "closureNote",
           ${RECOMMENDATION_ORDER.select()}
      FROM recommendations r
      JOIN transactions t ON t.id = r.transaction_id
      JOIN users cb ON cb.id = r.created_by_user_id
      LEFT JOIN users rb ON rb.id = r.responded_by_user_id
      LEFT JOIN users xb ON xb.id = r.closed_by_user_id
     WHERE ${Prisma.join(where, ' AND ')}
     ORDER BY ${RECOMMENDATION_ORDER.orderBy()}
     ${page ? RECOMMENDATION_ORDER.limit(page) : Prisma.empty}`;
}

function toRecommendation(r: RecommendationRow): Recommendation {
  return {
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
  };
}
