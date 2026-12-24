import { DomainEvent } from '../../../../domain/base/domain-event.base';
import type { MonitoringReportId } from '../value-objects';

type Base = { reportId: string; transactionId: string; reference: string; revision: number };

/** A report was started: a first draft, or an amendment of a published report. */
export class ReportDrafted extends DomainEvent<
  MonitoringReportId,
  Base & { supersedesReportId: string | null; amendmentReason: string | null; byUserId: string }
> {
  getEventName(): string {
    return 'monitoring_report.drafted';
  }
}

export class ReportEdited extends DomainEvent<
  MonitoringReportId,
  Base & { fields: string[]; byUserId: string }
> {
  getEventName(): string {
    return 'monitoring_report.edited';
  }
}

export class EvidenceAttached extends DomainEvent<
  MonitoringReportId,
  Base & {
    evidenceId: string;
    kind: string;
    fileName: string;
    sha256: string;
    size: number;
    byUserId: string;
  }
> {
  getEventName(): string {
    return 'monitoring_report.evidence_added';
  }
}

export class ReportSubmitted extends DomainEvent<MonitoringReportId, Base & { byUserId: string }> {
  getEventName(): string {
    return 'monitoring_report.submitted';
  }
}

export class ReportReturned extends DomainEvent<
  MonitoringReportId,
  Base & { remarks: string; byUserId: string }
> {
  getEventName(): string {
    return 'monitoring_report.returned';
  }
}

export class ReportPublished extends DomainEvent<
  MonitoringReportId,
  Base & { issuesFound: boolean; supersedesReportId: string | null; byUserId: string }
> {
  getEventName(): string {
    return 'monitoring_report.published';
  }
}

export class ReportSuperseded extends DomainEvent<
  MonitoringReportId,
  Base & { supersededByReportId: string; byUserId: string }
> {
  getEventName(): string {
    return 'monitoring_report.superseded';
  }
}
