import type { Breach } from './risk-alert.aggregate';

/** A scheduled rule's verdict: breached, within (clear any alert), or not judgeable (touch nothing). */
export type RuleVerdict =
  Breach | { breached: false; facts: Record<string, unknown> | null } | { unjudged: string };

/** What the market valuation says about one transaction, as the price rule needs it. Kobo as bigint. */
export type PriceInput = {
  perUnit: bigint | null;
  origin: 'market' | 'derived' | 'simulated' | null;
  freshness: 'current' | 'stale' | null;
  seriesCode: string | null;
  period: string | null;
  projectedSalePrice: bigint;
  procurementPrice: bigint;
  /** As the market valuation rounds them, so the alert and the market screen show the same figures. */
  priceVsProjectedBps: number | null;
  priceVsProcurementBps: number | null;
  thresholdBps: number;
};

/**
 * adverse_price (ADR-032): the current market price is below the projected sale price by MORE than
 * the transaction's deviation threshold — the same threshold, and the same strict "more than", as
 * the procurement shortfall (ADR-027). High from twice the threshold, or once the price is below
 * what was paid for the stock; medium otherwise.
 *
 * Only a current, real price judges: a simulated price is labelled as such and never raises or
 * clears an alert, and a stale or missing one says nothing about today, so it touches nothing.
 * Decided on exact kobo, never on the rounded percentage.
 */
export function judgePrice(p: PriceInput): RuleVerdict {
  if (p.perUnit === null || p.origin === null) return { unjudged: 'no_price' };
  if (p.origin === 'simulated') return { unjudged: 'simulated' };
  if (p.freshness !== 'current') return { unjudged: 'stale' };
  if (p.projectedSalePrice <= 0n) return { unjudged: 'no_projection' };
  const facts = {
    perUnit: p.perUnit.toString(),
    projectedSalePrice: p.projectedSalePrice.toString(),
    procurementPrice: p.procurementPrice.toString(),
    priceVsProjectedBps: p.priceVsProjectedBps ?? 0,
    priceVsProcurementBps: p.priceVsProcurementBps ?? 0,
    origin: p.origin,
    seriesCode: p.seriesCode,
    period: p.period,
  };
  const fall = (p.projectedSalePrice - p.perUnit) * 10_000n;
  const threshold = BigInt(p.thresholdBps) * p.projectedSalePrice;
  if (fall <= threshold) return { breached: false, facts };
  const high = fall >= 2n * threshold || p.perUnit < p.procurementPrice;
  return {
    breached: true,
    rule: 'adverse_price',
    severity: high ? 'high' : 'medium',
    thresholdBps: p.thresholdBps,
    milestoneId: null,
    title: 'Market price below projection',
    facts,
  };
}

export type MilestoneInput = {
  id: string;
  title: string;
  kind: string;
  dueDate: string;
  /** The milestone's computed status (milestone progress), as of today. */
  status: 'upcoming' | 'overdue' | 'achieved' | 'cancelled';
};

/**
 * milestone_overdue (ADR-032): a milestone past its due date and not met. A repayment overdue is
 * money owed and is high; anything else is medium. Met, cancelled, or moved into the future: clear.
 */
export function judgeMilestone(m: MilestoneInput): Exclude<RuleVerdict, { unjudged: string }> {
  const facts = { id: m.id, title: m.title, kind: m.kind, dueDate: m.dueDate };
  if (m.status !== 'overdue') return { breached: false, facts };
  return {
    breached: true,
    rule: 'milestone_overdue',
    severity: m.kind === 'repayment' ? 'high' : 'medium',
    thresholdBps: null,
    milestoneId: m.id,
    title: `Milestone overdue: ${m.title}`.slice(0, 200),
    facts,
  };
}
