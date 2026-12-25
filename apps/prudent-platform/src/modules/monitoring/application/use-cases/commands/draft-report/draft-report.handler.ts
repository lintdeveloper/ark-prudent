import { Inject, Injectable } from '@nestjs/common';
import type { CreateReportRequest, MonitoringReport as ReportView } from '@ark-prudent/contracts';
import type { IUseCase } from '../../../../../../application/ports/use-case.interface';
import { ApiException } from '../../../../../../infrastructure/api-exception';
import { AuditTrailService } from '../../../../../audit/application/audit-trail.service';
import { MembershipService } from '../../../../../organizations/application/membership.service';
import { requirePrudentOperator } from '../../../../../organizations/domain/membership';
import { requireActiveTransaction } from '../../../../../transactions/infrastructure/persistence/visibility';
import { MonitoringReport, type ReportContent } from '../../../../domain/model';
import {
  type IMonitoringReportRepository,
  MONITORING_REPORT_REPOSITORY,
} from '../../../../domain/repositories';
import { MonitoringReportId } from '../../../../domain/value-objects';
import { reportView } from '../../../report-access';
import { DraftReportCommand } from './draft-report.command';

/** ADR-026: a draft gets the tenant's next reference; an amendment keeps its predecessor's. */
@Injectable()
export class DraftReportHandler implements IUseCase<DraftReportCommand, ReportView> {
  constructor(
    private readonly membership: MembershipService,
    private readonly audit: AuditTrailService,
    @Inject(MONITORING_REPORT_REPOSITORY) private readonly reports: IMonitoringReportRepository,
  ) {}

  execute({ actor, transactionId, input }: DraftReportCommand): Promise<ReportView> {
    return this.membership.asMember(actor, async (tx, { member, scope }) => {
      requirePrudentOperator(member);
      // Visible and still active, locked FOR SHARE against a closure (ADR-033).
      await requireActiveTransaction(tx, member, transactionId);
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
      await this.audit.recordEvents(tx, scope, report);
      return reportView(tx, member, report.id.value);
    });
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
