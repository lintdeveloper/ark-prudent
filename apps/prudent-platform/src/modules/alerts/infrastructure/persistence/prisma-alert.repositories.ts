import { Injectable } from '@nestjs/common';
import type { Tx } from '@ark-prudent/database';
import {
  Recommendation,
  type RecommendationSnapshot,
  RiskAlert,
  type RiskAlertSnapshot,
} from '../../domain/model';
import type { IRecommendationRepository, IRiskAlertRepository } from '../../domain/repositories';
import type { RecommendationId, RiskAlertId } from '../../domain/value-objects';

const ALERT_COLUMNS = `
  id::text AS id, tenant_id::text AS "tenantId", transaction_id::text AS "transactionId", rule, status, severity,
  threshold_bps AS "thresholdBps", raised_at AS "raisedAt", raised_by_report_id::text AS "raisedByReportId",
  acknowledged_by_user_id::text AS "acknowledgedByUserId", acknowledged_at AS "acknowledgedAt",
  acknowledged_note AS "acknowledgedNote", cleared_at AS "clearedAt", cleared_by_report_id::text AS "clearedByReportId",
  resolved_by_user_id::text AS "resolvedByUserId", resolved_at AS "resolvedAt", resolution_reason AS "resolutionReason",
  updated_at AS "updatedAt", raised_by_user_id::text AS "raisedByUserId", milestone_id::text AS "milestoneId",
  title, detail, facts`;

@Injectable()
export class PrismaRiskAlertRepository implements IRiskAlertRepository {
  async findUnresolvedForUpdate(
    transactionId: string,
    rule: string,
    tx: Tx,
    milestoneId: string | null = null,
  ): Promise<RiskAlert | null> {
    const [row] = await tx.$queryRawUnsafe<RiskAlertSnapshot[]>(
      `SELECT ${ALERT_COLUMNS} FROM risk_alerts
        WHERE transaction_id = $1::uuid AND rule = $2 AND status <> 'resolved'
          AND milestone_id IS NOT DISTINCT FROM $3::uuid FOR UPDATE`,
      transactionId,
      rule,
      milestoneId,
    );
    return row ? RiskAlert.fromPersistence(row) : null;
  }

  async findUnresolvedByRuleForUpdate(rule: string, tx: Tx): Promise<RiskAlert[]> {
    const rows = await tx.$queryRawUnsafe<RiskAlertSnapshot[]>(
      `SELECT ${ALERT_COLUMNS} FROM risk_alerts WHERE rule = $1 AND status <> 'resolved' ORDER BY id FOR UPDATE`,
      rule,
    );
    return rows.map((r) => RiskAlert.fromPersistence(r));
  }

  async findByIdForUpdate(id: RiskAlertId, tx: Tx): Promise<RiskAlert | null> {
    const [row] = await tx.$queryRawUnsafe<RiskAlertSnapshot[]>(
      `SELECT ${ALERT_COLUMNS} FROM risk_alerts WHERE id = $1::uuid FOR UPDATE`,
      id.value,
    );
    return row ? RiskAlert.fromPersistence(row) : null;
  }

  async createInTransaction(alert: RiskAlert, tx: Tx): Promise<void> {
    const s = alert.toSnapshot();
    await tx.$executeRaw`
      INSERT INTO risk_alerts (id, tenant_id, transaction_id, rule, status, severity, threshold_bps, raised_at,
        raised_by_report_id, updated_at, raised_by_user_id, milestone_id, title, detail, facts)
      VALUES (${s.id}::uuid, ${s.tenantId}::uuid, ${s.transactionId}::uuid, ${s.rule}, ${s.status}, ${s.severity},
        ${s.thresholdBps}, ${s.raisedAt}, ${s.raisedByReportId}::uuid, ${s.updatedAt}, ${s.raisedByUserId}::uuid,
        ${s.milestoneId}::uuid, ${s.title}, ${s.detail}, ${s.facts === null ? null : JSON.stringify(s.facts)}::jsonb)`;
    await this.appendObservations(alert, tx);
  }

  async saveInTransaction(alert: RiskAlert, tx: Tx): Promise<void> {
    const s = alert.toSnapshot();
    await tx.$executeRaw`
      UPDATE risk_alerts
         SET status = ${s.status}, severity = ${s.severity},
             acknowledged_by_user_id = ${s.acknowledgedByUserId}::uuid, acknowledged_at = ${s.acknowledgedAt},
             acknowledged_note = ${s.acknowledgedNote},
             cleared_at = ${s.clearedAt}, cleared_by_report_id = ${s.clearedByReportId}::uuid,
             resolved_by_user_id = ${s.resolvedByUserId}::uuid, resolved_at = ${s.resolvedAt},
             resolution_reason = ${s.resolutionReason}, updated_at = ${s.updatedAt},
             facts = ${s.facts === null ? null : JSON.stringify(s.facts)}::jsonb
       WHERE id = ${s.id}::uuid`;
    await this.appendObservations(alert, tx);
  }

  private async appendObservations(alert: RiskAlert, tx: Tx): Promise<void> {
    const s = alert.toSnapshot();
    for (const o of alert.newObservations())
      await tx.$executeRaw`
        INSERT INTO risk_alert_observations (id, tenant_id, alert_id, transaction_id, report_id, expected_volume,
          verified_volume, deviation_bps, threshold_bps, severity, observed_at)
        VALUES (${o.id.value}::uuid, ${s.tenantId}::uuid, ${s.id}::uuid, ${s.transactionId}::uuid, ${o.reportId}::uuid,
          ${o.expectedVolume}::numeric, ${o.verifiedVolume}::numeric, ${o.shortfallBps}, ${o.thresholdBps},
          ${o.severity}, ${o.at})`;
  }
}

@Injectable()
export class PrismaRecommendationRepository implements IRecommendationRepository {
  async findByIdForUpdate(id: RecommendationId, tx: Tx): Promise<Recommendation | null> {
    const [row] = await tx.$queryRaw<RecommendationSnapshot[]>`
      SELECT id::text AS id, tenant_id::text AS "tenantId", transaction_id::text AS "transactionId",
             alert_id::text AS "alertId", title, action, priority, responsible_party AS "responsibleParty",
             to_char(due_date, 'YYYY-MM-DD') AS "dueDate", status, created_by_user_id::text AS "createdByUserId",
             created_at AS "createdAt", investee_response AS "investeeResponse",
             responded_by_user_id::text AS "respondedByUserId", responded_at AS "respondedAt",
             closed_by_user_id::text AS "closedByUserId", closed_at AS "closedAt", closure_note AS "closureNote",
             updated_at AS "updatedAt"
        FROM recommendations WHERE id = ${id.value}::uuid FOR UPDATE`;
    return row ? Recommendation.fromPersistence(row) : null;
  }

  async createInTransaction(r: Recommendation, tx: Tx): Promise<void> {
    const s = r.toSnapshot();
    await tx.$executeRaw`
      INSERT INTO recommendations (id, tenant_id, transaction_id, alert_id, title, action, priority, responsible_party,
        due_date, status, created_by_user_id, created_at, updated_at)
      VALUES (${s.id}::uuid, ${s.tenantId}::uuid, ${s.transactionId}::uuid, ${s.alertId}::uuid, ${s.title}, ${s.action},
        ${s.priority}, ${s.responsibleParty}, ${s.dueDate}::date, ${s.status}, ${s.createdByUserId}::uuid,
        ${s.createdAt}, ${s.updatedAt})`;
  }

  async saveInTransaction(r: Recommendation, tx: Tx): Promise<void> {
    const s = r.toSnapshot();
    await tx.$executeRaw`
      UPDATE recommendations
         SET status = ${s.status}, investee_response = ${s.investeeResponse},
             responded_by_user_id = ${s.respondedByUserId}::uuid, responded_at = ${s.respondedAt},
             closed_by_user_id = ${s.closedByUserId}::uuid, closed_at = ${s.closedAt}, closure_note = ${s.closureNote},
             updated_at = ${s.updatedAt}
       WHERE id = ${s.id}::uuid`;
  }
}
