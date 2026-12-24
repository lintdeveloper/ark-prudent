import { Module } from '@nestjs/common';
import { POLICY_ENGINE } from './policy-engine.port';
import { DenyAllPolicyEngine, PolicyEvaluator } from './policy-evaluator.service';

/** Policy evaluation: context-aware decisions over actions. Engine adapter pending ADR-005 approval. */
@Module({
  providers: [
    { provide: POLICY_ENGINE, useClass: DenyAllPolicyEngine },
    {
      provide: PolicyEvaluator,
      useFactory: (e: DenyAllPolicyEngine) => new PolicyEvaluator(e),
      inject: [POLICY_ENGINE],
    },
  ],
  exports: [PolicyEvaluator],
})
export class PolicyModule {}
