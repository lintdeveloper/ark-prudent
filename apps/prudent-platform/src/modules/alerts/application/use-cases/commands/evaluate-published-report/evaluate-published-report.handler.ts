import { Inject, Injectable } from '@nestjs/common';
import { AlertEmailNotifier } from '../../../alert-email-notifier';
import type { IUseCase } from '../../../../../../application/ports/use-case.interface';
import { AuditTrailService } from '../../../../../audit/application/audit-trail.service';
import { CURRENT_VERIFIED_ORDER } from '../../../../../transactions/infrastructure/persistence/transaction-read';
import { RiskAlert, evaluateShortfall } from '../../../../domain/model';
import { type IRiskAlertRepository, RISK_ALERT_REPOSITORY } from '../../../../domain/repositories';
import { EvaluatePublishedReportCommand } from './evaluate-published-report.command';

/**
 * A report without a verified volume says nothing about procurement and is ignored. Resolves to the
 * rule of the alert it raised, if it raised one, so the caller can count it once its transaction
 * commits.
 */
@Injectable()
export class EvaluatePublishedReportHandler implements IUseCase<
  EvaluatePublishedReportCommand,
  'procurement_shortfall' | null
> {
  constructor(
    private readonly audit: AuditTrailService,
    @Inject(RISK_ALERT_REPOSITORY) private readonly alerts: IRiskAlertRepository,
    private readonly emails: AlertEmailNotifier,
  ) {}

  async execute({
    tx,
    scope,
    reportId,
  }: EvaluatePublishedReportCommand): Promise<'procurement_shortfall' | null> {
    const [row] = await tx.$queryRaw<
      {
        transactionId: string;
        status: string;
        verifiedVolume: string | null;
        expectedVolume: string;
        thresholdBps: number;
      }[]
    >`
      SELECT r.transaction_id::text AS "transactionId", r.status, r.verified_volume::text AS "verifiedVolume",
             t.expected_volume::text AS "expectedVolume", t.deviation_threshold_bps AS "thresholdBps"
        FROM monitoring_reports r JOIN transactions t ON t.id = r.transaction_id
       WHERE r.id = ${reportId}::uuid`;
    if (!row) throw new Error(`report ${reportId} not found while evaluating alerts`);
    if (row.status !== 'published') throw new Error('alerts are evaluated only for a published report');
    const verifiedVolume = row.verifiedVolume;
    if (verifiedVolume === null) return null;
    // Only the transaction's CURRENT verified position is evaluated. An amendment of an older period
    // corrects history; it neither clears nor raises an alert against a later period (review fix).
    const [current] = await tx.$queryRaw<{ id: string }[]>`
      SELECT m.id::text AS id FROM monitoring_reports m
       WHERE m.transaction_id = ${row.transactionId}::uuid AND m.status = 'published' AND m.verified_volume IS NOT NULL
       ORDER BY ${CURRENT_VERIFIED_ORDER} LIMIT 1`;
    if (current?.id !== reportId) return null;

    // One evaluation per transaction at a time: two publications can never both raise an alert.
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${`risk_alert:${row.transactionId}`}))::text AS locked`;
    const reading = {
      reportId,
      expectedVolume: row.expectedVolume,
      verifiedVolume,
      thresholdBps: row.thresholdBps,
      evaluation: evaluateShortfall({
        expectedVolume: row.expectedVolume,
        verifiedVolume,
        thresholdBps: row.thresholdBps,
      }),
    };
    const now = new Date();
    const open = await this.alerts.findUnresolvedForUpdate(row.transactionId, 'procurement_shortfall', tx);
    if (open) {
      open.observe(reading, now);
      await this.alerts.saveInTransaction(open, tx);
      await this.audit.recordEvents(tx, scope, open);
    } else if (reading.evaluation.breached) {
      const alert = RiskAlert.raise({
        tenantId: scope.tenantId,
        transactionId: row.transactionId,
        rule: 'procurement_shortfall',
        reading,
        now,
      });
      await this.alerts.createInTransaction(alert, tx);
      await this.audit.recordEvents(tx, scope, alert);
      await this.emails.alertRaised(tx, scope.tenantId, alert.id.value);
      return 'procurement_shortfall';
    }
    return null;
  }
}
