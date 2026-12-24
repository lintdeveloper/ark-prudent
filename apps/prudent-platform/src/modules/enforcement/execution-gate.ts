import { type DecisionOutcome, allowsExecution } from '@ark-prudent/contracts';
import type { Obligation } from '../policy/policy-engine.port';
import { type GovernedAction, actionDigest } from './action-digest';

/** What an enforcement point holds when it is about to perform an action. */
export type DecisionForExecution = {
  decisionId: string;
  outcome: DecisionOutcome;
  actionDigest: string;
  expiresAt: Date;
  obligations: readonly Obligation[];
};

export type ExecutionRefusal =
  'outcome_does_not_permit' | 'action_changed' | 'decision_expired' | 'obligation_not_understood';

export class ExecutionRefused extends Error {
  override readonly name = 'ExecutionRefused';
  constructor(
    readonly reason: ExecutionRefusal,
    readonly decisionId: string,
  ) {
    super(`execution refused (${reason}) for decision ${decisionId}`);
  }
}

/**
 * The check an enforcement point runs immediately before the effect. Deciding and enforcing are
 * separate: a decision is only honoured for the exact action it was made about, while it is fresh,
 * and only if the enforcer can carry out every obligation attached to it. Unknown obligation =
 * refuse, because silently skipping one turns a "restrict" into a "permit".
 */
export function assertExecutionPermitted(
  decision: DecisionForExecution,
  action: GovernedAction,
  opts: { now: Date; understoodObligations: ReadonlySet<string> },
): void {
  if (!allowsExecution(decision.outcome))
    throw new ExecutionRefused('outcome_does_not_permit', decision.decisionId);
  if (opts.now >= decision.expiresAt) throw new ExecutionRefused('decision_expired', decision.decisionId);
  if (actionDigest(action) !== decision.actionDigest)
    throw new ExecutionRefused('action_changed', decision.decisionId);
  if (decision.obligations.some((o) => !opts.understoodObligations.has(o.type))) {
    throw new ExecutionRefused('obligation_not_understood', decision.decisionId);
  }
}
