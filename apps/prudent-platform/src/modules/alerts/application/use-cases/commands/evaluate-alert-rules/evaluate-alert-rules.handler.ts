import { Inject, Injectable, Logger } from '@nestjs/common';
import { AlertEmailNotifier } from '../../../alert-email-notifier';
import type { AlertEvaluation } from '@ark-prudent/contracts';
import type { Tx, TenantScope } from '@ark-prudent/database';
import { appMetrics } from '@ark-prudent/telemetry';
import type { IUseCase } from '../../../../../../application/ports/use-case.interface';
import { AuditTrailService } from '../../../../../audit/application/audit-trail.service';
import { loadValuer } from '../../../../../market/application/transaction-valuer';
import { milestoneViews } from '../../../../../milestones/application/milestone-views';
import { MembershipService } from '../../../../../organizations/application/membership.service';
import type { Member } from '../../../../../organizations/domain/membership';
import { requirePrudentAdmin } from '../../../../../organizations/domain/membership';
import { readTransactions } from '../../../../../transactions/infrastructure/persistence/transaction-read';
import { RiskAlert, type RuleVerdict, judgeMilestone, judgePrice } from '../../../../domain/model';
import { type IRiskAlertRepository, RISK_ALERT_REPOSITORY } from '../../../../domain/repositories';
import { EvaluateAlertRulesCommand } from './evaluate-alert-rules.command';

type Tally = Omit<AlertEvaluation, 'transactions' | 'priceUnjudged' | 'skipped' | 'failed'> & {
  /** The rule of each alert raised, counted once the transaction commits. */
  raisedRules: string[];
};

/**
 * How long one evaluation may wait for a lock before it gives the transaction up until the next
 * run. Well under PostgreSQL's deadlock_timeout (1 s): an evaluation that would complete a lock
 * cycle with a request — a publication holding the audit chain and waiting for this transaction's
 * alert lock, say — abandons its wait first, so the request proceeds and is never the deadlock
 * victim (review fix).
 */
const LOCK_WAIT_MS = 250;

/**
 * The scheduled alert rules (ADR-032), for one tenant, acting as its Prudent organization.
 *
 * - adverse_price, per active transaction, from the same valuation the market screen shows.
 * - milestone_overdue, per milestone on an active transaction.
 *
 * Each transaction is evaluated in its OWN short database transaction, so locks are held for one
 * transaction's evaluation only, and one transaction that fails or is busy does not hold up, or
 * roll back, the rest of the tenant (review fix). A busy one is skipped and picked up next run.
 *
 * Each unresolved alert follows its condition: still breached (the reading follows, a cleared one
 * reopens) or no longer (it clears and waits for a person to resolve it). A rule that cannot judge —
 * a simulated, stale or missing price — touches nothing. Closed transactions are not evaluated; an
 * alert left on one stays until a person resolves it. Every change is recorded in the audit trail.
 */
@Injectable()
export class EvaluateAlertRulesHandler implements IUseCase<EvaluateAlertRulesCommand, AlertEvaluation> {
  private readonly log = new Logger(EvaluateAlertRulesHandler.name);

  constructor(
    private readonly membership: MembershipService,
    private readonly audit: AuditTrailService,
    @Inject(RISK_ALERT_REPOSITORY) private readonly alerts: IRiskAlertRepository,
    private readonly emails: AlertEmailNotifier,
  ) {}

  async execute({ tenantId, today, requestedBy }: EvaluateAlertRulesCommand): Promise<AlertEvaluation> {
    if (requestedBy) {
      if (requestedBy.tenantId !== tenantId)
        throw new Error('an administrator runs the rules for their own tenant');
      await this.membership.asMember(requestedBy, (_tx, { member }) =>
        Promise.resolve(requirePrudentAdmin(member)),
      );
    }
    const result: AlertEvaluation = {
      transactions: 0,
      raised: 0,
      observed: 0,
      cleared: 0,
      priceUnjudged: 0,
      skipped: 0,
      failed: 0,
    };
    const ids = await this.membership.asPrudentOrganization(tenantId, async (tx, { member }) =>
      (await readTransactions(tx, member)).filter((t) => t.status === 'active').map((t) => t.id),
    );
    if (!ids) return result;
    result.transactions = ids.length;
    for (const id of ids) {
      try {
        const r = await this.membership.asPrudentOrganization(tenantId, (tx, ctx) =>
          this.evaluateOne(tx, ctx.member, ctx.scope, id, today),
        );
        if (!r) continue;
        // Committed: only now is an alert raised (a rolled-back evaluation raised nothing).
        for (const rule of r.raisedRules) appMetrics.alertRaised(rule);
        result.raised += r.raised;
        result.observed += r.observed;
        result.cleared += r.cleared;
        if (r.priceUnjudged) result.priceUnjudged++;
      } catch (e) {
        if (isLockTimeout(e)) result.skipped++;
        else {
          result.failed++;
          this.log.error(`alert rules: transaction ${id} failed: ${(e as Error).message}`);
        }
      }
    }
    return result;
  }

  private async evaluateOne(
    tx: Tx,
    member: Member,
    scope: TenantScope,
    transactionId: string,
    today: string,
  ): Promise<(Tally & { priceUnjudged: boolean }) | null> {
    await tx.$executeRawUnsafe(`SET LOCAL lock_timeout = '${LOCK_WAIT_MS}ms'`);
    // The same lock as report publication: one alert evaluation per transaction at a time.
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${`risk_alert:${transactionId}`}))::text AS locked`;
    const [t] = await readTransactions(tx, member, transactionId);
    if (!t || t.status !== 'active') return null;
    const tally: Tally = { raised: 0, observed: 0, cleared: 0, raisedRules: [] };
    const market = await (await loadValuer(tx, today))(t);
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
    const priceUnjudged = 'unjudged' in verdict;
    if (!('unjudged' in verdict)) await this.apply(tx, scope, t.id, 'adverse_price', null, verdict, tally);
    for (const m of await milestoneViews(tx, member, { transactionId: t.id }, today)) {
      const v = judgeMilestone({
        id: m.id,
        title: m.title,
        kind: m.kind,
        dueDate: m.dueDate,
        status: m.status,
      });
      await this.apply(tx, scope, t.id, 'milestone_overdue', m.id, v, tally);
    }
    return { ...tally, priceUnjudged };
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
      await this.emails.alertRaised(tx, scope.tenantId, alert.id.value);
      tally.raised++;
      tally.raisedRules.push(rule);
    }
  }
}

/** PostgreSQL's lock_not_available (55P03): the evaluation gave up waiting, by design. */
export function isLockTimeout(error: unknown): boolean {
  const cause = (error as { meta?: { driverAdapterError?: { cause?: { originalCode?: string } } } })?.meta
    ?.driverAdapterError?.cause;
  return cause?.originalCode === '55P03';
}
