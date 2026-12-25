import { Inject, Injectable } from '@nestjs/common';
import type { AlertEvaluation } from '@ark-prudent/contracts';
import type { Tx, TenantScope } from '@ark-prudent/database';
import type { IUseCase } from '../../../../../../application/ports/use-case.interface';
import { AuditTrailService } from '../../../../../audit/application/audit-trail.service';
import { loadValuer } from '../../../../../market/application/transaction-valuer';
import { milestoneViews } from '../../../../../milestones/application/milestone-views';
import { MembershipService } from '../../../../../organizations/application/membership.service';
import { requirePrudentAdmin } from '../../../../../organizations/domain/membership';
import { readTransactions } from '../../../../../transactions/infrastructure/persistence/transaction-read';
import { RiskAlert, type RuleVerdict, judgeMilestone, judgePrice } from '../../../../domain/model';
import { type IRiskAlertRepository, RISK_ALERT_REPOSITORY } from '../../../../domain/repositories';
import { EvaluateAlertRulesCommand } from './evaluate-alert-rules.command';

type Tally = Omit<AlertEvaluation, 'transactions' | 'priceUnjudged'>;

/**
 * The scheduled alert rules (ADR-032), for one tenant, acting as its Prudent organization.
 *
 * - adverse_price, per active transaction, from the same valuation the market screen shows.
 * - milestone_overdue, per milestone on an active transaction.
 *
 * Each unresolved alert follows its condition: still breached (the reading follows, a cleared one
 * reopens) or no longer (it clears and waits for a person to resolve it). A rule that cannot judge —
 * a simulated, stale or missing price — touches nothing. Closed transactions are not evaluated; an
 * alert left on one stays until a person resolves it. Every change is recorded in the audit trail.
 */
@Injectable()
export class EvaluateAlertRulesHandler implements IUseCase<EvaluateAlertRulesCommand, AlertEvaluation> {
  constructor(
    private readonly membership: MembershipService,
    private readonly audit: AuditTrailService,
    @Inject(RISK_ALERT_REPOSITORY) private readonly alerts: IRiskAlertRepository,
  ) {}

  async execute({ tenantId, today, requestedBy }: EvaluateAlertRulesCommand): Promise<AlertEvaluation> {
    if (requestedBy) {
      if (requestedBy.tenantId !== tenantId)
        throw new Error('an administrator runs the rules for their own tenant');
      await this.membership.asMember(requestedBy, async (_tx, { member }) => requirePrudentAdmin(member));
    }
    const result = await this.membership.asPrudentOrganization(tenantId, async (tx, { member, scope }) => {
      const tally: Tally = { raised: 0, observed: 0, cleared: 0 };
      const active = (await readTransactions(tx, member)).filter((t) => t.status === 'active');
      const value = await loadValuer(tx, today);
      const milestones = await milestoneViews(tx, member, {}, today);
      let priceUnjudged = 0;

      for (const t of active) {
        // The same lock as report publication: one alert evaluation per transaction at a time.
        await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${`risk_alert:${t.id}`}))::text AS locked`;
        const market = await value(t);
        const verdict = judgePrice({
          perUnit: market.price ? BigInt(market.price.perUnit) : null,
          origin: market.price?.origin ?? null,
          freshness: market.price?.freshness.status ?? null,
          seriesCode: market.price?.source.seriesCode ?? null,
          period: market.price?.observation.period ?? null,
          projectedSalePrice: BigInt(t.projectedSalePrice),
          procurementPrice: BigInt(t.procurementPrice),
          priceVsProjectedBps: market.priceVsProjectedBps,
          priceVsProcurementBps: market.priceVsProcurementBps,
          thresholdBps: t.deviationThresholdBps,
        });
        if ('unjudged' in verdict) priceUnjudged++;
        else await this.apply(tx, scope, t.id, 'adverse_price', null, verdict, tally);

        for (const m of milestones.filter((x) => x.transaction.id === t.id)) {
          const v = judgeMilestone({
            id: m.id,
            title: m.title,
            kind: m.kind,
            dueDate: m.dueDate,
            status: m.status,
          });
          await this.apply(tx, scope, t.id, 'milestone_overdue', m.id, v, tally);
        }
      }
      return { transactions: active.length, priceUnjudged, ...tally };
    });
    return result ?? { transactions: 0, raised: 0, observed: 0, cleared: 0, priceUnjudged: 0 };
  }

  private async apply(
    tx: Tx,
    scope: TenantScope,
    transactionId: string,
    rule: 'adverse_price' | 'milestone_overdue',
    milestoneId: string | null,
    verdict: Exclude<RuleVerdict, { unjudged: string }>,
    tally: Tally,
  ): Promise<void> {
    const now = new Date();
    const open = await this.alerts.findUnresolvedForUpdate(transactionId, rule, tx, milestoneId);
    if (open) {
      const change = open.follow(verdict, now);
      if (!change) return;
      if (change === 'cleared') tally.cleared++;
      else tally.observed++;
      await this.alerts.saveInTransaction(open, tx);
      await this.audit.recordEvents(tx, scope, open);
    } else if (verdict.breached) {
      const alert = RiskAlert.raiseFor({ tenantId: scope.tenantId, transactionId, condition: verdict, now });
      await this.alerts.createInTransaction(alert, tx);
      await this.audit.recordEvents(tx, scope, alert);
      tally.raised++;
    }
  }
}
