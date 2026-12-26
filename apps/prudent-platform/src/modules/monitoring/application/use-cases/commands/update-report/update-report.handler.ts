import { Inject, Injectable } from '@nestjs/common';
import type { MonitoringReport as ReportView } from '@ark-prudent/contracts';
import type { IUseCase } from '../../../../../../application/ports/use-case.interface';
import { ApiException } from '../../../../../../infrastructure/api-exception';
import { AuditTrailService } from '../../../../../audit/application/audit-trail.service';
import { MembershipService } from '../../../../../organizations/application/membership.service';
import { requirePrudentOperator } from '../../../../../organizations/domain/membership';
import {
  type IMonitoringReportRepository,
  MONITORING_REPORT_REPOSITORY,
} from '../../../../domain/repositories';
import { loadReportForUpdate, reportView } from '../../../report-access';
import { UpdateReportCommand } from './update-report.command';

/** Change a draft's content; the editor becomes a contributor (and so cannot publish it). */
@Injectable()
export class UpdateReportHandler implements IUseCase<UpdateReportCommand, ReportView> {
  constructor(
    private readonly membership: MembershipService,
    private readonly audit: AuditTrailService,
    @Inject(MONITORING_REPORT_REPOSITORY) private readonly reports: IMonitoringReportRepository,
  ) {}

  execute({ actor, reportId, input }: UpdateReportCommand): Promise<ReportView> {
    return this.membership.asMember(actor, async (tx, { member, scope }) => {
      requirePrudentOperator(member);
      const { expectedUpdatedAt, ...changes } = input;
      // Loaded FOR UPDATE: the comparison and the write see the same row, so no edit slips between.
      const report = await loadReportForUpdate(this.reports, tx, reportId);
      if (expectedUpdatedAt !== undefined && report.updatedAt.getTime() !== Date.parse(expectedUpdatedAt))
        throw new ApiException('report_changed', {
          message: 'This report changed since you read it. Read it again, then make your change.',
        });
      report.edit(changes, member.userId, new Date());
      await this.reports.saveInTransaction(report, tx);
      await this.audit.recordEvents(tx, scope, report);
      return reportView(tx, member, reportId);
    });
  }
}
