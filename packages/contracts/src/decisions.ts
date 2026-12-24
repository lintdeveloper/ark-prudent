/**
 * Decision outcomes as they appear on the wire. Precedence (most restrictive first) is the order
 * of this array; the policy module combines outcomes with it. Kept here because PEPs in other
 * processes and languages must agree on the vocabulary.
 */
export const DECISION_OUTCOMES = [
  'deny',
  'require_step_up',
  'require_approval',
  'restrict',
  'permit',
] as const;
export type DecisionOutcome = (typeof DECISION_OUTCOMES)[number];

/** Outcomes under which an enforcement point may let the action proceed (restrict = with obligations). */
export function allowsExecution(outcome: DecisionOutcome): boolean {
  return outcome === 'permit' || outcome === 'restrict';
}
