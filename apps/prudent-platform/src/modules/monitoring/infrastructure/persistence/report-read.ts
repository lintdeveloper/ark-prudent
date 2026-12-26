import type { Evidence, Finding, MonitoringReport } from '@ark-prudent/contracts';
import { Prisma, type Tx } from '@ark-prudent/database';
import type { Member } from '../../../organizations/domain/membership';
import { iso } from '../../../transactions/infrastructure/persistence/transaction-read';
import { visibleTransactions } from '../../../transactions/infrastructure/persistence/visibility';
import { Keyset, type PageRequest } from '../../../../infrastructure/keyset';
import { Page } from '../../../../infrastructure/response-envelope';

/**
 * Which reports a member may read: Prudent sees every report on the book. An investor or investee
 * sees published and superseded reports only, on transactions it can see. Row-level security
 * enforces the same rule underneath; this predicate keeps the query honest about it.
 */
export function visibleReports(member: Member): Prisma.Sql {
  const status =
    member.organization.type === 'prudent'
      ? Prisma.sql`TRUE`
      : Prisma.sql`r.status IN ('published', 'superseded')`;
  return Prisma.sql`(${visibleTransactions(member)} AND ${status})`;
}

type Row = {
  id: string;
  transactionId: string;
  reference: string;
  revision: number;
  status: MonitoringReport['status'];
  supersedesReportId: string | null;
  supersededByReportId: string | null;
  amendmentReason: string | null;
  periodStart: string;
  periodEnd: string;
  visitDates: string[];
  siteLocation: string;
  summary: string;
  verifiedVolume: string | null;
  unit: string;
  findings: Finding[];
  createdById: string;
  createdByName: string;
  createdAt: Date;
  submittedById: string | null;
  submittedByName: string | null;
  submittedAt: Date | null;
  publishedById: string | null;
  publishedByName: string | null;
  publishedAt: Date | null;
  issuesFound: boolean | null;
  supersededAt: Date | null;
  updatedAt: Date;
};

type EvidenceRow = Omit<Evidence, 'uploadedBy' | 'uploadedAt' | 'capturedAt'> & {
  uploadedById: string;
  uploadedByName: string;
  uploadedAt: Date;
  capturedAt: Date | null;
};

type ReportFilter = { id?: string; transactionId?: string; status?: MonitoringReport['status'] };

/** Newest reference first, latest revision first; the id makes the order total (ADR-035). */
const REPORT_ORDER = new Keyset(
  [
    { sql: Prisma.sql`r.reference`, kind: 'text' },
    { sql: Prisma.sql`r.revision`, kind: 'int' },
    { sql: Prisma.sql`r.id`, kind: 'uuid' },
  ],
  'desc',
);

export async function readReports(tx: Tx, member: Member, filter: ReportFilter): Promise<MonitoringReport[]> {
  return toReports(tx, member, await queryReports(tx, member, filter));
}

/** One page of reports, sought in SQL; evidence and returns are read for that page only. */
export async function readReportPage(
  tx: Tx,
  member: Member,
  filter: ReportFilter,
  page: PageRequest,
): Promise<Page<MonitoringReport>> {
  const { kept, nextCursor } = REPORT_ORDER.cut(await queryReports(tx, member, filter, page), page);
  return new Page(await toReports(tx, member, kept), { perPage: page.perPage, nextCursor });
}

async function queryReports(
  tx: Tx,
  member: Member,
  filter: ReportFilter,
  page?: PageRequest,
): Promise<(Row & { pageKey: string[] })[]> {
  const where = [visibleReports(member)];
  if (filter.id) where.push(Prisma.sql`r.id = ${filter.id}::uuid`);
  if (filter.transactionId) where.push(Prisma.sql`r.transaction_id = ${filter.transactionId}::uuid`);
  if (filter.status) where.push(Prisma.sql`r.status = ${filter.status}`);
  if (page) where.push(REPORT_ORDER.after(page));
  return tx.$queryRaw<(Row & { pageKey: string[] })[]>`
    SELECT r.id::text AS id, r.transaction_id::text AS "transactionId", r.reference, r.revision, r.status,
           r.supersedes_report_id::text AS "supersedesReportId",
           (SELECT n.id::text FROM monitoring_reports n WHERE n.supersedes_report_id = r.id) AS "supersededByReportId",
           r.amendment_reason AS "amendmentReason",
           to_char(r.period_start, 'YYYY-MM-DD') AS "periodStart", to_char(r.period_end, 'YYYY-MM-DD') AS "periodEnd",
           ARRAY(SELECT to_char(d, 'YYYY-MM-DD') FROM unnest(r.visit_dates) d ORDER BY d) AS "visitDates",
           r.site_location AS "siteLocation", r.summary, r.verified_volume::text AS "verifiedVolume", t.unit, r.findings,
           cb.id::text AS "createdById", cb.display_name AS "createdByName", r.created_at AS "createdAt",
           sb.id::text AS "submittedById", sb.display_name AS "submittedByName", r.submitted_at AS "submittedAt",
           pb.id::text AS "publishedById", pb.display_name AS "publishedByName", r.published_at AS "publishedAt",
           r.issues_found AS "issuesFound", r.superseded_at AS "supersededAt", r.updated_at AS "updatedAt",
           ${REPORT_ORDER.select()}
      FROM monitoring_reports r
      JOIN transactions t ON t.id = r.transaction_id
      JOIN users cb ON cb.id = r.created_by_user_id
      LEFT JOIN users sb ON sb.id = r.submitted_by_user_id
      LEFT JOIN users pb ON pb.id = r.published_by_user_id
     WHERE ${Prisma.join(where, ' AND ')}
     ORDER BY ${REPORT_ORDER.orderBy()}
     ${page ? REPORT_ORDER.limit(page) : Prisma.empty}`;
}

async function toReports(tx: Tx, member: Member, rows: Row[]): Promise<MonitoringReport[]> {
  if (rows.length === 0) return [];

  const ids = rows.map((r) => r.id);
  const evidence = await tx.$queryRaw<(EvidenceRow & { reportId: string })[]>`
    SELECT e.id::text AS id, e.report_id::text AS "reportId", e.kind, e.file_name AS "fileName",
           e.content_type AS "contentType", e.size_bytes AS size, e.sha256,
           u.id::text AS "uploadedById", u.display_name AS "uploadedByName", e.uploaded_at AS "uploadedAt",
           e.captured_at AS "capturedAt", e.captured_at_source AS "capturedAtSource",
           e.latitude::float8 AS latitude, e.longitude::float8 AS longitude, e.location_source AS "locationSource"
      FROM monitoring_evidence e JOIN users u ON u.id = e.uploaded_by_user_id
     WHERE e.report_id = ANY(${ids}::uuid[])
     ORDER BY e.uploaded_at, e.id`;
  // Returns are Prudent's review notes on a draft: never read for anyone else.
  const returns =
    member.organization.type === 'prudent'
      ? await tx.$queryRaw<{ reportId: string; byId: string; byName: string; at: Date; remarks: string }[]>`
          SELECT x.report_id::text AS "reportId", u.id::text AS "byId", u.display_name AS "byName",
                 x.returned_at AS at, x.remarks
            FROM monitoring_report_returns x JOIN users u ON u.id = x.returned_by_user_id
           WHERE x.report_id = ANY(${ids}::uuid[])
           ORDER BY x.returned_at, x.id`
      : [];
  // Who prepared each report, in the order they first did, from the list maker-checker is enforced
  // on. Prudent-only, and THIS branch is what enforces it: unlike the returns above (their own table,
  // a Prudent-only policy), contributor_user_ids is a column of a row investors may read.
  const contributors =
    member.organization.type === 'prudent'
      ? await tx.$queryRaw<{ reportId: string; id: string; name: string }[]>`
          SELECT r.id::text AS "reportId", u.id::text AS id, u.display_name AS name
            FROM monitoring_reports r
           CROSS JOIN LATERAL unnest(r.contributor_user_ids) WITH ORDINALITY AS c(user_id, n)
            JOIN users u ON u.id = c.user_id
           WHERE r.id = ANY(${ids}::uuid[])
           ORDER BY r.id, c.n`
      : [];

  const person = (id: string | null, name: string | null) => (id ? { id, name: name ?? '' } : null);
  return rows.map((r) => ({
    id: r.id,
    transactionId: r.transactionId,
    reference: r.reference,
    revision: r.revision,
    status: r.status,
    supersedesReportId: r.supersedesReportId,
    supersededByReportId: r.supersededByReportId,
    amendmentReason: r.amendmentReason,
    periodStart: r.periodStart,
    periodEnd: r.periodEnd,
    visitDates: r.visitDates,
    siteLocation: r.siteLocation,
    summary: r.summary,
    verifiedVolume: r.verifiedVolume,
    unit: r.unit,
    findings: r.findings,
    evidence: evidence
      .filter((e) => e.reportId === r.id)
      .map(({ reportId, uploadedById, uploadedByName, uploadedAt, capturedAt, ...e }) => ({
        ...e,
        reportId,
        uploadedBy: { id: uploadedById, name: uploadedByName },
        uploadedAt: iso(uploadedAt)!,
        capturedAt: iso(capturedAt),
      })),
    returns: returns
      .filter((x) => x.reportId === r.id)
      .map((x) => ({ by: { id: x.byId, name: x.byName }, at: iso(x.at)!, remarks: x.remarks })),
    contributors: contributors.filter((c) => c.reportId === r.id).map(({ id, name }) => ({ id, name })),
    history: {
      createdBy: { id: r.createdById, name: r.createdByName },
      createdAt: iso(r.createdAt)!,
      submittedBy: person(r.submittedById, r.submittedByName),
      submittedAt: iso(r.submittedAt),
      publishedBy: person(r.publishedById, r.publishedByName),
      publishedAt: iso(r.publishedAt),
      issuesFound: r.issuesFound,
      supersededAt: iso(r.supersededAt),
    },
    updatedAt: iso(r.updatedAt)!,
  }));
}
