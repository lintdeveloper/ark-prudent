import { Injectable } from '@nestjs/common';
import type { Tx } from '@ark-prudent/database';
import { type EvidenceSnapshot, MonitoringReport, type MonitoringReportSnapshot } from '../../domain/model';
import type { IMonitoringReportRepository } from '../../domain/repositories';
import type { MonitoringReportId } from '../../domain/value-objects';

/** The MonitoringReport aggregate over PostgreSQL. */
@Injectable()
export class PrismaMonitoringReportRepository implements IMonitoringReportRepository {
  async nextReference(tenantId: string, year: number, tx: Tx): Promise<string> {
    // One allocator per tenant at a time, released when the transaction ends.
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${`monitoring_report_reference:${tenantId}`}))::text AS locked`;
    const [row] = await tx.$queryRaw<{ n: number }[]>`
      SELECT (COALESCE(MAX(split_part(reference, '-', 3)::int), 0) + 1)::int AS n
        FROM monitoring_reports WHERE tenant_id = ${tenantId}::uuid AND reference LIKE ${`PMR-${year}-%`}`;
    return `PMR-${year}-${String(row!.n).padStart(4, '0')}`;
  }

  async createInTransaction(report: MonitoringReport, tx: Tx): Promise<boolean> {
    const s = report.toSnapshot();
    const inserted = await tx.$queryRaw<unknown[]>`
      INSERT INTO monitoring_reports (id, tenant_id, transaction_id, reference, revision, supersedes_report_id,
        amendment_reason, status, period_start, period_end, visit_dates, site_location, summary, verified_volume,
        findings, contributor_user_ids, created_by_user_id, created_at, updated_at)
      VALUES (${s.id}::uuid, ${s.tenantId}::uuid, ${s.transactionId}::uuid, ${s.reference}, ${s.revision},
        ${s.supersedesReportId}::uuid, ${s.amendmentReason}, ${s.status}, ${s.periodStart}::date, ${s.periodEnd}::date,
        ${s.visitDates}::date[], ${s.siteLocation}, ${s.summary}, ${s.verifiedVolume}::numeric,
        ${JSON.stringify(s.findings)}::jsonb, ${s.contributorUserIds}::uuid[], ${s.createdByUserId}::uuid,
        ${s.createdAt}, ${s.updatedAt})
      ON CONFLICT DO NOTHING
      RETURNING id`;
    if (inserted.length === 0) return false;
    await this.appendChildren(report, tx);
    return true;
  }

  async findByIdForUpdate(id: MonitoringReportId, tx: Tx): Promise<MonitoringReport | null> {
    const [row] = await tx.$queryRaw<MonitoringReportSnapshot[]>`
      SELECT r.id::text AS id, r.tenant_id::text AS "tenantId", r.transaction_id::text AS "transactionId",
             r.reference, r.revision, r.supersedes_report_id::text AS "supersedesReportId",
             r.amendment_reason AS "amendmentReason", r.status,
             to_char(r.period_start, 'YYYY-MM-DD') AS "periodStart", to_char(r.period_end, 'YYYY-MM-DD') AS "periodEnd",
             ARRAY(SELECT to_char(d, 'YYYY-MM-DD') FROM unnest(r.visit_dates) d ORDER BY d) AS "visitDates",
             r.site_location AS "siteLocation", r.summary, r.verified_volume::text AS "verifiedVolume", r.findings,
             r.contributor_user_ids::text[] AS "contributorUserIds", r.created_by_user_id::text AS "createdByUserId",
             r.created_at AS "createdAt", r.updated_at AS "updatedAt",
             r.submitted_by_user_id::text AS "submittedByUserId", r.submitted_at AS "submittedAt",
             r.published_by_user_id::text AS "publishedByUserId", r.published_at AS "publishedAt",
             r.issues_found AS "issuesFound", r.superseded_at AS "supersededAt"
        FROM monitoring_reports r WHERE r.id = ${id.value}::uuid
         FOR UPDATE OF r`;
    if (!row) return null;
    const evidence = await tx.$queryRaw<EvidenceSnapshot[]>`
      SELECT id::text, kind, file_name AS "fileName", content_type AS "contentType", size_bytes AS size, sha256,
             uploaded_by_user_id::text AS "uploadedByUserId", uploaded_at AS "uploadedAt",
             captured_at AS "capturedAt", captured_at_source AS "capturedAtSource",
             latitude::float8 AS latitude, longitude::float8 AS longitude, location_source AS "locationSource"
        FROM monitoring_evidence WHERE report_id = ${id.value}::uuid ORDER BY uploaded_at, id`;
    return MonitoringReport.fromPersistence(row, evidence);
  }

  async saveInTransaction(report: MonitoringReport, tx: Tx): Promise<void> {
    const s = report.toSnapshot();
    await tx.$executeRaw`
      UPDATE monitoring_reports
         SET status = ${s.status}, period_start = ${s.periodStart}::date, period_end = ${s.periodEnd}::date,
             visit_dates = ${s.visitDates}::date[], site_location = ${s.siteLocation}, summary = ${s.summary},
             verified_volume = ${s.verifiedVolume}::numeric, findings = ${JSON.stringify(s.findings)}::jsonb,
             contributor_user_ids = ${s.contributorUserIds}::uuid[], updated_at = ${s.updatedAt},
             submitted_by_user_id = ${s.submittedByUserId}::uuid, submitted_at = ${s.submittedAt},
             published_by_user_id = ${s.publishedByUserId}::uuid, published_at = ${s.publishedAt},
             issues_found = ${s.issuesFound}, superseded_at = ${s.supersededAt}
       WHERE id = ${s.id}::uuid`;
    await this.appendChildren(report, tx);
  }

  private async appendChildren(report: MonitoringReport, tx: Tx): Promise<void> {
    const s = report.toSnapshot();
    for (const evidence of report.newEvidence()) {
      const e = evidence.toSnapshot();
      await tx.$executeRaw`
        INSERT INTO monitoring_evidence (id, tenant_id, report_id, kind, file_name, content_type, size_bytes, sha256,
          uploaded_by_user_id, uploaded_at, captured_at, captured_at_source, latitude, longitude, location_source)
        VALUES (${e.id}::uuid, ${s.tenantId}::uuid, ${s.id}::uuid, ${e.kind}, ${e.fileName}, ${e.contentType}, ${e.size},
          ${e.sha256}, ${e.uploadedByUserId}::uuid, ${e.uploadedAt}, ${e.capturedAt}, ${e.capturedAtSource},
          ${e.latitude}::numeric, ${e.longitude}::numeric, ${e.locationSource})`;
    }
    for (const r of report.newReturns()) {
      await tx.$executeRaw`
        INSERT INTO monitoring_report_returns (id, tenant_id, report_id, remarks, returned_by_user_id, returned_at)
        VALUES (${r.id.value}::uuid, ${s.tenantId}::uuid, ${s.id}::uuid, ${r.remarks}, ${r.byUserId}::uuid, ${r.at})`;
    }
  }
}
