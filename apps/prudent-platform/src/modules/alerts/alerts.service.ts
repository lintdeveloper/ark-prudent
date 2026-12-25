import { Inject, Injectable } from '@nestjs/common';
import type { ActorContext } from '@ark-prudent/auth';
import type {
  AlertStatus,
  CreateRecommendationRequest,
  Recommendation as RecommendationView,
  RiskAlert as AlertView,
} from '@ark-prudent/contracts';
import type { TenantScope, Tx } from '@ark-prudent/database';
import { ApiException } from '../../infrastructure/api-exception';
import { AuditTrailService } from '../audit/audit-trail.service';
import {
  type Member,
  requireInvestee,
  requirePrudentOperator,
  requirePrudentStaff,
} from '../organizations/domain/membership';
import { MembershipService } from '../organizations/application/membership.service';
import { CURRENT_VERIFIED_ORDER } from '../transactions/infrastructure/persistence/transaction-read';
import { visibleTransactions } from '../transactions/infrastructure/persistence/visibility';
import { readAlerts, readRecommendations } from './infrastructure/persistence/alert-read';
import { evaluateShortfall, Recommendation, RiskAlert } from './domain/model';
import {
  type IRecommendationRepository,
  type IRiskAlertRepository,
  RECOMMENDATION_REPOSITORY,
  RISK_ALERT_REPOSITORY,
} from './domain/repositories';
import { RecommendationId, RiskAlertId } from './domain/value-objects';

type Aggregate = { pullDomainEvents(): { getEventName(): string; payload: unknown }[] };

/**
 * Risk alerts and recommendations (ADR-027). Alerts are raised and followed only from PUBLISHED
 * reports, inside the publishing transaction; people acknowledge and resolve them. Recommendations
 * are Prudent's; the investee responds; Prudent closes.
 */
@Injectable()
export class AlertsService {
  constructor(
    private readonly membership: MembershipService,
    private readonly audit: AuditTrailService,
    @Inject(RISK_ALERT_REPOSITORY) private readonly alerts: IRiskAlertRepository,
    @Inject(RECOMMENDATION_REPOSITORY) private readonly recommendations: IRecommendationRepository,
  ) {}

  /**
   * Called by the monitoring module in the SAME database transaction that publishes a report, so a
   * published report and its alert can never disagree. A report without a verified volume says
   * nothing about procurement and is ignored.
   */
  async evaluatePublishedReport(tx: Tx, scope: TenantScope, reportId: string): Promise<void> {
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
    if (verifiedVolume === null) return;
    // Only the transaction's CURRENT verified position is evaluated. An amendment of an older period
    // corrects history; it neither clears nor raises an alert against a later period (review fix).
    const [current] = await tx.$queryRaw<{ id: string }[]>`
      SELECT m.id::text AS id FROM monitoring_reports m
       WHERE m.transaction_id = ${row.transactionId}::uuid AND m.status = 'published' AND m.verified_volume IS NOT NULL
       ORDER BY ${CURRENT_VERIFIED_ORDER} LIMIT 1`;
    if (current?.id !== reportId) return;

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
      await this.recordEvents(tx, scope, open);
    } else if (reading.evaluation.breached) {
      const alert = RiskAlert.raise({
        tenantId: scope.tenantId,
        transactionId: row.transactionId,
        rule: 'procurement_shortfall',
        reading,
        now,
      });
      await this.alerts.createInTransaction(alert, tx);
      await this.recordEvents(tx, scope, alert);
    }
  }

  listForTransaction(actor: ActorContext, transactionId: string): Promise<AlertView[]> {
    return this.membership.asMember(actor, async (tx, { member }) => {
      await this.requireTransaction(tx, member, transactionId);
      return readAlerts(tx, member, { transactionId });
    });
  }

  list(actor: ActorContext, status?: AlertStatus): Promise<AlertView[]> {
    return this.membership.asMember(actor, (tx, { member }) => readAlerts(tx, member, { status }));
  }

  get(actor: ActorContext, id: string): Promise<AlertView> {
    return this.membership.asMember(actor, (tx, { member }) => this.alertView(tx, member, id));
  }

  acknowledge(actor: ActorContext, id: string, note?: string): Promise<AlertView> {
    return this.changeAlert(actor, id, (alert, member, now) =>
      alert.acknowledge(member.userId, note ?? null, now),
    );
  }

  resolve(actor: ActorContext, id: string, reason: string): Promise<AlertView> {
    return this.changeAlert(actor, id, (alert, member, now) => alert.resolve(member.userId, reason, now));
  }

  createRecommendation(
    actor: ActorContext,
    transactionId: string,
    input: CreateRecommendationRequest,
  ): Promise<RecommendationView> {
    return this.membership.asMember(actor, async (tx, { member, scope }) => {
      requirePrudentOperator(member);
      await this.requireTransaction(tx, member, transactionId);
      if (input.alertId) {
        const [alert] = await tx.$queryRaw<unknown[]>`
          SELECT 1 FROM risk_alerts WHERE id = ${input.alertId}::uuid AND transaction_id = ${transactionId}::uuid`;
        if (!alert)
          throw new ApiException('validation_failed', {
            message: '1 field needs attention.',
            fields: [
              { field: 'alertId', code: 'invalid_value', message: 'Not an alert on this transaction.' },
            ],
          });
      }
      const r = Recommendation.record({
        tenantId: scope.tenantId,
        transactionId,
        alertId: input.alertId ?? null,
        title: input.title,
        action: input.action,
        priority: input.priority,
        responsibleParty: input.responsibleParty,
        dueDate: input.dueDate ?? null,
        byUserId: member.userId,
        now: new Date(),
      });
      await this.recommendations.createInTransaction(r, tx);
      await this.recordEvents(tx, scope, r);
      return this.recommendationView(tx, member, r.id.value);
    });
  }

  listRecommendations(actor: ActorContext, transactionId: string): Promise<RecommendationView[]> {
    return this.membership.asMember(actor, async (tx, { member }) => {
      await this.requireTransaction(tx, member, transactionId);
      return readRecommendations(tx, member, { transactionId });
    });
  }

  respond(actor: ActorContext, id: string, text: string): Promise<RecommendationView> {
    return this.changeRecommendation(actor, id, requireInvestee, (r, member, now) =>
      r.respond(text, member.userId, now),
    );
  }

  complete(actor: ActorContext, id: string, note: string): Promise<RecommendationView> {
    return this.changeRecommendation(actor, id, requirePrudentOperator, (r, member, now) =>
      r.complete(note, member.userId, now),
    );
  }

  withdraw(actor: ActorContext, id: string, reason: string): Promise<RecommendationView> {
    return this.changeRecommendation(actor, id, requirePrudentOperator, (r, member, now) =>
      r.withdraw(reason, member.userId, now),
    );
  }

  private changeAlert(
    actor: ActorContext,
    id: string,
    apply: (alert: RiskAlert, member: Member, now: Date) => void,
  ): Promise<AlertView> {
    return this.membership.asMember(actor, async (tx, { member, scope }) => {
      requirePrudentStaff(member);
      const alert = await this.alerts.findByIdForUpdate(RiskAlertId.fromString(id), tx);
      if (!alert) throw alertNotFound();
      apply(alert, member, new Date());
      await this.alerts.saveInTransaction(alert, tx);
      await this.recordEvents(tx, scope, alert);
      return this.alertView(tx, member, id);
    });
  }

  private changeRecommendation(
    actor: ActorContext,
    id: string,
    authorize: (member: Member) => void,
    apply: (r: Recommendation, member: Member, now: Date) => void,
  ): Promise<RecommendationView> {
    return this.membership.asMember(actor, async (tx, { member, scope }) => {
      authorize(member);
      const r = await this.recommendations.findByIdForUpdate(RecommendationId.fromString(id), tx);
      // An investee only reaches recommendations on its own transactions (RLS and this check).
      if (!r || !(await this.canSeeTransaction(tx, member, r.transactionId))) throw recommendationNotFound();
      apply(r, member, new Date());
      await this.recommendations.saveInTransaction(r, tx);
      await this.recordEvents(tx, scope, r);
      return this.recommendationView(tx, member, id);
    });
  }

  private async requireTransaction(tx: Tx, member: Member, transactionId: string): Promise<void> {
    if (!(await this.canSeeTransaction(tx, member, transactionId)))
      throw new ApiException('not_found', { message: 'Transaction not found.' });
  }

  private async canSeeTransaction(tx: Tx, member: Member, transactionId: string): Promise<boolean> {
    const [found] = await tx.$queryRaw<unknown[]>`
      SELECT 1 FROM transactions t WHERE t.id = ${transactionId}::uuid AND ${visibleTransactions(member)}`;
    return Boolean(found);
  }

  private async alertView(tx: Tx, member: Member, id: string): Promise<AlertView> {
    const [alert] = await readAlerts(tx, member, { id });
    if (!alert) throw alertNotFound();
    return alert;
  }

  private async recommendationView(tx: Tx, member: Member, id: string): Promise<RecommendationView> {
    const [r] = await readRecommendations(tx, member, { id });
    if (!r) throw recommendationNotFound();
    return r;
  }

  private async recordEvents(tx: Tx, scope: TenantScope, aggregate: Aggregate): Promise<void> {
    for (const event of aggregate.pullDomainEvents())
      await this.audit.record(tx, scope, event.getEventName(), event.payload as Record<string, unknown>);
  }
}

const alertNotFound = () => new ApiException('not_found', { message: 'Alert not found.' });
const recommendationNotFound = () => new ApiException('not_found', { message: 'Recommendation not found.' });
