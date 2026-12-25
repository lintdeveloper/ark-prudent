import { Inject, Injectable } from '@nestjs/common';
import type { MonitoringReport as ReportView } from '@ark-prudent/contracts';
import type { IUseCase } from '../../../../../../application/ports/use-case.interface';
import { AuditTrailService } from '../../../../../audit/application/audit-trail.service';
import { MembershipService } from '../../../../../organizations/application/membership.service';
import { requirePrudentReviewer } from '../../../../../organizations/domain/membership';
import {
  type IMonitoringReportRepository,
  MONITORING_REPORT_REPOSITORY,
} from '../../../../domain/repositories';
import { loadReportForUpdate, reportView } from '../../../report-access';
import { ReturnReportCommand } from './return-report.command';

/** A reviewer sends a submitted report back to draft with remarks. */
@Injectable()
export class ReturnReportHandler implements IUseCase<ReturnReportCommand, ReportView> {
  constructor(
    private readonly membership: MembershipService,
    private readonly audit: AuditTrailService,
    @Inject(MONITORING_REPORT_REPOSITORY) private readonly reports: IMonitoringReportRepository,
  ) {}

  execute({ actor, reportId, input }: ReturnReportCommand): Promise<ReportView> {
    return this.membership.asMember(actor, async (tx, { member, scope }) => {
      requirePrudentReviewer(member);
      const report = await loadReportForUpdate(this.reports, tx, reportId);
      report.returnToDraft(input.remarks, member.userId, new Date());
      await this.reports.saveInTransaction(report, tx);
      await this.audit.recordEvents(tx, scope, report);
      return reportView(tx, member, reportId);
    });
  }
}
