import { Inject, Injectable } from '@nestjs/common';
import type { MonitoringReport as ReportView } from '@ark-prudent/contracts';
import { appMetrics } from '@ark-prudent/telemetry';
import type { IUseCase } from '../../../../../../application/ports/use-case.interface';
import { EvaluatePublishedReportCommand } from '../../../../../alerts/application/use-cases/commands/evaluate-published-report/evaluate-published-report.command';
import { EvaluatePublishedReportHandler } from '../../../../../alerts/application/use-cases/commands/evaluate-published-report/evaluate-published-report.handler';
import { AuditTrailService } from '../../../../../audit/application/audit-trail.service';
import { MembershipService } from '../../../../../organizations/application/membership.service';
import { requirePrudentReviewer } from '../../../../../organizations/domain/membership';
import {
  type IMonitoringReportRepository,
  MONITORING_REPORT_REPOSITORY,
} from '../../../../domain/repositories';
import { loadReportForUpdate, reportView } from '../../../report-access';
import { PublishReportCommand } from './publish-report.command';

/**
 * Verify and publish, never by a contributor (maker-checker). An amendment supersedes the report it
 * amends in the same step, and the shortfall rule is evaluated in the same database transaction.
 */
@Injectable()
export class PublishReportHandler implements IUseCase<PublishReportCommand, ReportView> {
  constructor(
    private readonly membership: MembershipService,
    private readonly audit: AuditTrailService,
    @Inject(MONITORING_REPORT_REPOSITORY) private readonly reports: IMonitoringReportRepository,
    private readonly evaluateAlerts: EvaluatePublishedReportHandler,
  ) {}

  async execute({ actor, reportId, issuesFound }: PublishReportCommand): Promise<ReportView> {
    const { view, raised } = await this.membership.asMember(actor, async (tx, { member, scope }) => {
      requirePrudentReviewer(member);
      const report = await loadReportForUpdate(this.reports, tx, reportId);
      const now = new Date();
      report.publish(issuesFound, member.userId, now);
      await this.reports.saveInTransaction(report, tx);
      await this.audit.recordEvents(tx, scope, report);
      if (report.supersedesReportId) {
        const previous = await loadReportForUpdate(this.reports, tx, report.supersedesReportId);
        previous.supersede(report, member.userId, now);
        await this.reports.saveInTransaction(previous, tx);
        await this.audit.recordEvents(tx, scope, previous);
      }
      // A2: the published figures are checked against the transaction's threshold in this same
      // transaction, so a published report and its alert never disagree. Drafts never get here.
      const raised = await this.evaluateAlerts.execute(
        new EvaluatePublishedReportCommand(tx, scope, reportId),
      );
      return { view: await reportView(tx, member, reportId), raised };
    });
    // Counted after the commit: a publication that rolled back raised nothing.
    if (raised) appMetrics.alertRaised(raised);
    return view;
  }
}
