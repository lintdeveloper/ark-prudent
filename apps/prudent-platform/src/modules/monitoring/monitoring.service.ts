import { Inject, Injectable } from '@nestjs/common';
import type { ActorContext } from '@ark-prudent/auth';
import {
  type CreateReportRequest,
  EVIDENCE_MAX_BYTES,
  type EvidenceUploadFields,
  type MonitoringReport as ReportView,
  type ReturnReportRequest,
  type UpdateReportRequest,
} from '@ark-prudent/contracts';
import type { TenantScope, Tx } from '@ark-prudent/database';
import { ApiException } from '../../infrastructure/api-exception';
import { EvaluatePublishedReportCommand } from '../alerts/application/use-cases/commands/evaluate-published-report/evaluate-published-report.command';
import { EvaluatePublishedReportHandler } from '../alerts/application/use-cases/commands/evaluate-published-report/evaluate-published-report.handler';
import { AuditTrailService } from '../audit/audit-trail.service';
import {
  type Member,
  requirePrudentOperator,
  requirePrudentReviewer,
} from '../organizations/domain/membership';
import { MembershipService } from '../organizations/application/membership.service';
import { visibleTransactions } from '../transactions/infrastructure/persistence/visibility';
import { cleanFileName, sniffContentType } from './domain/model/content-type';
import { MonitoringReport, type ReportContent } from './domain/model';
import { type IMonitoringReportRepository, MONITORING_REPORT_REPOSITORY } from './domain/repositories';
import { MonitoringReportId } from './domain/value-objects';
import { EVIDENCE_STORAGE, type EvidenceStorage } from './application/ports/evidence-storage.port';
import { readReports, visibleReports } from './infrastructure/persistence/report-read';

export type UploadedFile = { buffer: Buffer; originalname: string; size: number };

const reportNotFound = () => new ApiException('not_found', { message: 'Report not found.' });

/**
 * Monitoring reports (ADR-026). Every change goes through the MonitoringReport aggregate: load it
 * under its row lock, ask it, save it, and record its events in the audit trail in the same database
 * transaction. Reads are queries scoped by `visibleReports`.
 */
@Injectable()
export class MonitoringService {
  constructor(
    private readonly membership: MembershipService,
    private readonly audit: AuditTrailService,
    @Inject(MONITORING_REPORT_REPOSITORY) private readonly reports: IMonitoringReportRepository,
    @Inject(EVIDENCE_STORAGE) private readonly storage: EvidenceStorage,
    private readonly evaluateAlerts: EvaluatePublishedReportHandler,
  ) {}

  /** A first draft on a transaction, or (with `supersedesReportId`) an amendment of a published one. */
  create(actor: ActorContext, transactionId: string, input: CreateReportRequest): Promise<ReportView> {
    return this.membership.asMember(actor, async (tx, { member, scope }) => {
      requirePrudentOperator(member);
      await this.requireTransaction(tx, member, transactionId);
      const content = toContent(input);
      const now = new Date();
      let report: MonitoringReport;
      if (input.supersedesReportId !== undefined) {
        const previous = await this.reports.findByIdForUpdate(
          MonitoringReportId.fromString(input.supersedesReportId),
          tx,
        );
        if (!previous || previous.transactionId !== transactionId)
          throw new ApiException('validation_failed', {
            message: '1 field needs attention.',
            fields: [
              {
                field: 'supersedesReportId',
                code: 'invalid_value',
                message: 'Not a report on this transaction.',
              },
            ],
          });
        report = MonitoringReport.amend(previous, {
          content,
          reason: input.amendmentReason!,
          byUserId: member.userId,
          now,
        });
      } else {
        const reference = await this.reports.nextReference(scope.tenantId, now.getUTCFullYear(), tx);
        report = MonitoringReport.draft({
          tenantId: scope.tenantId,
          transactionId,
          reference,
          content,
          byUserId: member.userId,
          now,
        });
      }
      if (!(await this.reports.createInTransaction(report, tx)))
        throw new ApiException('report_already_amended', {
          message: 'This report already has an amendment. Continue that one instead.',
        });
      await this.recordEvents(tx, scope, report);
      return this.view(tx, member, report.id.value);
    });
  }

  list(actor: ActorContext, transactionId: string): Promise<ReportView[]> {
    return this.membership.asMember(actor, async (tx, { member }) => {
      await this.requireTransaction(tx, member, transactionId);
      return readReports(tx, member, { transactionId });
    });
  }

  get(actor: ActorContext, id: string): Promise<ReportView> {
    return this.membership.asMember(actor, (tx, { member }) => this.view(tx, member, id));
  }

  update(actor: ActorContext, id: string, input: UpdateReportRequest): Promise<ReportView> {
    return this.change(actor, id, requirePrudentOperator, (report, member, now) =>
      report.edit(input, member.userId, now),
    );
  }

  submit(actor: ActorContext, id: string): Promise<ReportView> {
    return this.change(actor, id, requirePrudentOperator, (report, member, now) =>
      report.submit(member.userId, now),
    );
  }

  returnToDraft(actor: ActorContext, id: string, input: ReturnReportRequest): Promise<ReportView> {
    return this.change(actor, id, requirePrudentReviewer, (report, member, now) =>
      report.returnToDraft(input.remarks, member.userId, now),
    );
  }

  /** Verify and publish. If this is an amendment, the report it amends is superseded in the same step. */
  publish(actor: ActorContext, id: string, issuesFound: boolean): Promise<ReportView> {
    return this.membership.asMember(actor, async (tx, { member, scope }) => {
      requirePrudentReviewer(member);
      const report = await this.load(tx, id);
      const now = new Date();
      report.publish(issuesFound, member.userId, now);
      await this.reports.saveInTransaction(report, tx);
      await this.recordEvents(tx, scope, report);
      if (report.supersedesReportId) {
        const previous = await this.load(tx, report.supersedesReportId);
        previous.supersede(report, member.userId, now);
        await this.reports.saveInTransaction(previous, tx);
        await this.recordEvents(tx, scope, previous);
      }
      // A2: the published figures are checked against the transaction's threshold in this same
      // transaction, so a published report and its alert never disagree. Drafts never get here.
      await this.evaluateAlerts.execute(new EvaluatePublishedReportCommand(tx, scope, id));
      return this.view(tx, member, id);
    });
  }

  /**
   * Attach a file to a draft. Its type is read from its bytes, never from the client's claim, and it
   * is stored by SHA-256 before the row is written. If the transaction then rolls back, the stored
   * bytes are unreferenced but harmless: the same upload later finds them already in place.
   */
  attachEvidence(
    actor: ActorContext,
    id: string,
    file: UploadedFile | undefined,
    fields: EvidenceUploadFields,
  ): Promise<ReportView> {
    if (!file || file.size === 0)
      throw new ApiException('validation_failed', {
        message: '1 field needs attention.',
        fields: [{ field: 'file', code: 'required', message: 'Attach a file.' }],
      });
    if (file.size > EVIDENCE_MAX_BYTES) throw new ApiException('payload_too_large');
    const contentType = sniffContentType(file.buffer);
    if (!contentType) throw new ApiException('unsupported_media_type');
    return this.change(actor, id, requirePrudentOperator, async (report, member, now, tenantId) => {
      report.assertAcceptsEvidence(); // before the bytes are stored, not after
      const sha256 = await this.storage.put(tenantId, file.buffer);
      report.attachEvidence(
        {
          kind: fields.kind,
          fileName: cleanFileName(file.originalname),
          contentType,
          size: file.size,
          sha256,
          capturedAt: fields.capturedAt ? new Date(fields.capturedAt) : null,
          capturedAtSource: fields.capturedAtSource ?? null,
          latitude: fields.latitude ?? null,
          longitude: fields.longitude ?? null,
          locationSource: fields.locationSource ?? null,
        },
        member.userId,
        now,
      );
    });
  }

  /** The bytes of one evidence file, if the caller may see its report. */
  evidenceContent(
    actor: ActorContext,
    reportId: string,
    evidenceId: string,
  ): Promise<{ bytes: Buffer; contentType: string; fileName: string }> {
    return this.membership.asMember(actor, async (tx, { member, scope }) => {
      const [row] = await tx.$queryRaw<{ sha256: string; contentType: string; fileName: string }[]>`
        SELECT e.sha256, e.content_type AS "contentType", e.file_name AS "fileName"
          FROM monitoring_evidence e
          JOIN monitoring_reports r ON r.id = e.report_id
          JOIN transactions t ON t.id = r.transaction_id
         WHERE e.id = ${evidenceId}::uuid AND r.id = ${reportId}::uuid AND ${visibleReports(member)}`;
      if (!row) throw new ApiException('not_found', { message: 'Evidence not found.' });
      return { bytes: await this.storage.get(scope.tenantId, row.sha256), ...row };
    });
  }

  private change(
    actor: ActorContext,
    id: string,
    authorize: (member: Member) => void,
    apply: (report: MonitoringReport, member: Member, now: Date, tenantId: string) => unknown,
  ): Promise<ReportView> {
    return this.membership.asMember(actor, async (tx, { member, scope }) => {
      authorize(member);
      const report = await this.load(tx, id);
      await apply(report, member, new Date(), scope.tenantId);
      await this.reports.saveInTransaction(report, tx);
      await this.recordEvents(tx, scope, report);
      return this.view(tx, member, id);
    });
  }

  private async load(tx: Tx, id: string): Promise<MonitoringReport> {
    const report = await this.reports.findByIdForUpdate(MonitoringReportId.fromString(id), tx);
    if (!report) throw reportNotFound();
    return report;
  }

  private async requireTransaction(tx: Tx, member: Member, transactionId: string): Promise<void> {
    const [found] = await tx.$queryRaw<unknown[]>`
      SELECT 1 FROM transactions t WHERE t.id = ${transactionId}::uuid AND ${visibleTransactions(member)}`;
    if (!found) throw new ApiException('not_found', { message: 'Transaction not found.' });
  }

  private async view(tx: Tx, member: Member, id: string): Promise<ReportView> {
    const [report] = await readReports(tx, member, { id });
    if (!report) throw reportNotFound();
    return report;
  }

  /** The aggregate's events are the audit entries, written in the same database transaction. */
  private async recordEvents(tx: Tx, scope: TenantScope, report: MonitoringReport): Promise<void> {
    for (const event of report.pullDomainEvents())
      await this.audit.record(tx, scope, event.getEventName(), event.payload as Record<string, unknown>);
  }
}

function toContent(input: CreateReportRequest): ReportContent {
  return {
    periodStart: input.periodStart,
    periodEnd: input.periodEnd,
    visitDates: input.visitDates,
    siteLocation: input.siteLocation,
    summary: input.summary,
    verifiedVolume: input.verifiedVolume ?? null,
    findings: input.findings,
  };
}
