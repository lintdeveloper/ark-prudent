import { Inject, Injectable, Logger } from '@nestjs/common';
import {
  POLICY_ENGINE,
  type PolicyEngine,
  type PolicyEvaluation,
  type PolicyRequest,
} from './policy-engine.port';
import { isDecisionOutcome } from './outcome-lattice';

export type EvaluatedDecision = PolicyEvaluation & { engine: string; failClosed: boolean };

/**
 * Wraps the engine so that every failure mode becomes a DENY: a thrown error, a timeout, a
 * reported evaluation error, or an outcome outside the vocabulary. Engines that skip a broken
 * policy and evaluate the rest are how a forbid silently stops applying.
 */
@Injectable()
export class PolicyEvaluator {
  private readonly logger = new Logger(PolicyEvaluator.name);

  constructor(
    @Inject(POLICY_ENGINE) private readonly engine: PolicyEngine,
    private readonly timeoutMs = 250,
  ) {}

  async evaluate(request: PolicyRequest): Promise<EvaluatedDecision> {
    let result: PolicyEvaluation;
    try {
      result = await Promise.race([
        this.engine.evaluate(request),
        new Promise<never>((_, reject) =>
          setTimeout(() => reject(new Error('policy evaluation timed out')), this.timeoutMs).unref(),
        ),
      ]);
    } catch (e) {
      this.logger.error({ err: e, engine: this.engine.name }, 'policy evaluation failed; denying');
      return deny(this.engine.name, [e instanceof Error ? e.message : 'evaluation failed']);
    }
    if (!isDecisionOutcome(result.outcome))
      return deny(this.engine.name, ['engine returned an unknown outcome']);
    if (result.errors.length > 0) return deny(this.engine.name, result.errors);
    return { ...result, engine: this.engine.name, failClosed: false };
  }
}

function deny(engine: string, errors: string[]): EvaluatedDecision {
  return {
    outcome: 'deny',
    determiningPolicies: ['prudent:fail-closed'],
    obligations: [],
    errors,
    engine,
    failClosed: true,
  };
}

/** The only engine binding until the engine decision is approved: refuses everything, explicitly. */
export class DenyAllPolicyEngine implements PolicyEngine {
  readonly name = 'deny-all';
  evaluate(): Promise<PolicyEvaluation> {
    return Promise.resolve({
      outcome: 'deny',
      determiningPolicies: ['prudent:no-engine-configured'],
      obligations: [],
      errors: [],
    });
  }
}
