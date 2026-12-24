import { DECISION_OUTCOMES, type DecisionOutcome } from '@ark-prudent/contracts';

const RANK = new Map<DecisionOutcome, number>(DECISION_OUTCOMES.map((o, i) => [o, i]));

export function isDecisionOutcome(value: unknown): value is DecisionOutcome {
  return typeof value === 'string' && RANK.has(value as DecisionOutcome);
}

/**
 * Combine outcomes from several policy tiers: the MOST RESTRICTIVE wins
 * (deny > require_step_up > require_approval > restrict > permit).
 * No outcomes at all is a deny: absence of a permit is not a permit.
 */
export function combineOutcomes(outcomes: readonly DecisionOutcome[]): DecisionOutcome {
  if (outcomes.length === 0) return 'deny';
  return outcomes.reduce((worst, o) => ((RANK.get(o) ?? 0) < (RANK.get(worst) ?? 0) ? o : worst));
}
