import type { MonitoringReport as ReportView } from '@ark-prudent/contracts';
import type { Tx } from '@ark-prudent/database';
import { ApiException } from '../../../infrastructure/api-exception';
import type { Member } from '../../organizations/domain/membership';
import type { MonitoringReport } from '../domain/model';
import type { IMonitoringReportRepository } from '../domain/repositories';
import { MonitoringReportId } from '../domain/value-objects';
import { readReports } from '../infrastructure/persistence/report-read';

/** Lookups the report use cases share. */
export const reportNotFound = () => new ApiException('not_found', { message: 'Report not found.' });

/** The report under its row lock, for a change. */
export async function loadReportForUpdate(
  reports: IMonitoringReportRepository,
  tx: Tx,
  id: string,
): Promise<MonitoringReport> {
  const report = await reports.findByIdForUpdate(MonitoringReportId.fromString(id), tx);
  if (!report) throw reportNotFound();
  return report;
}

/** The report as the member may see it (drafts and remarks stay inside Prudent). */
export async function reportView(tx: Tx, member: Member, id: string): Promise<ReportView> {
  const [report] = await readReports(tx, member, { id });
  if (!report) throw reportNotFound();
  return report;
}
