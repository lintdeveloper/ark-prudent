import type { Tx } from '@ark-prudent/database';
import type { MonitoringReport } from '../model';
import type { MonitoringReportId } from '../value-objects';

export const MONITORING_REPORT_REPOSITORY = Symbol('MONITORING_REPORT_REPOSITORY');

/**
 * Loads and saves the MonitoringReport aggregate, in the caller's tenant transaction. Writes are
 * Prudent's only (row-level security refuses anyone else). Reads for display are queries.
 */
export interface IMonitoringReportRepository {
  /** The next readable reference in this tenant and year, e.g. PMR-2026-0007. Serialised per tenant. */
  nextReference(tenantId: string, year: number, tx: Tx): Promise<string>;

  /**
   * Inserts a new report (a first draft or an amendment). Returns false when a unique key refuses it:
   * for an amendment, that means the report already has one.
   */
  createInTransaction(report: MonitoringReport, tx: Tx): Promise<boolean>;

  /** The report with its evidence, its row locked, so concurrent changes are decided in order. */
  findByIdForUpdate(id: MonitoringReportId, tx: Tx): Promise<MonitoringReport | null>;

  /** Writes the report row and appends any new evidence and returns. */
  saveInTransaction(report: MonitoringReport, tx: Tx): Promise<void>;
}
