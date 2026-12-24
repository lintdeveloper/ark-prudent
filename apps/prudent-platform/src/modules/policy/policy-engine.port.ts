import type { ActorContext } from '@ark-prudent/auth';
import type { DecisionOutcome } from '@ark-prudent/contracts';

/** What is being asked: a typed action on a resource, with its parameters and request context. */
export type PolicyRequest = {
  actor: ActorContext;
  action: { type: string; resource: { type: string; id: string }; params: Record<string, unknown> };
  context: Record<string, unknown>;
};

/** An instruction the enforcement point must carry out for the action to proceed (e.g. cap an amount). */
export type Obligation = { type: string; [key: string]: unknown };

export type PolicyEvaluation = {
  outcome: DecisionOutcome;
  /** Ids of the policies that produced the outcome: the "why" recorded in evidence. */
  determiningPolicies: string[];
  obligations: Obligation[];
  /** Engine-reported evaluation errors. Any error makes the evaluator deny. */
  errors: string[];
};

/**
 * The policy engine port. The engine choice (Cedar recommended in ADR-005) is AWAITING APPROVAL,
 * so no engine adapter is implemented yet; the only binding is DenyAllPolicyEngine.
 */
export interface PolicyEngine {
  readonly name: string;
  evaluate(request: PolicyRequest): Promise<PolicyEvaluation>;
}

export const POLICY_ENGINE = Symbol('POLICY_ENGINE');
