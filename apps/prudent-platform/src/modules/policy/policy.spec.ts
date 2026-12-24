import { describe, expect, it } from 'vitest';
import { brandActor } from '@ark-prudent/auth';
import { combineOutcomes } from './outcome-lattice';
import type { PolicyEngine, PolicyRequest } from './policy-engine.port';
import { DenyAllPolicyEngine, PolicyEvaluator } from './policy-evaluator.service';

const request: PolicyRequest = {
  actor: brandActor({
    kind: 'agent',
    subject: 'u1',
    tenantId: '0193f1a2-0000-7000-8000-000000000001',
    roles: [],
    audience: 'prudent-platform',
  }),
  action: {
    type: 'payments:payout.create',
    resource: { type: 'account', id: 'acct_ops' },
    params: { amount: '400000000' },
  },
  context: {},
};
const engine = (impl: PolicyEngine['evaluate']): PolicyEngine => ({ name: 'stub', evaluate: impl });

describe('combineOutcomes', () => {
  it('lets the most restrictive outcome win', () => {
    expect(combineOutcomes(['permit', 'restrict', 'require_approval'])).toBe('require_approval');
    expect(combineOutcomes(['permit', 'deny', 'require_step_up'])).toBe('deny');
    expect(combineOutcomes(['permit', 'restrict'])).toBe('restrict');
  });

  it('treats no outcome as deny', () => {
    expect(combineOutcomes([])).toBe('deny');
  });
});

describe('PolicyEvaluator (fail-closed)', () => {
  it('passes a clean engine result through', async () => {
    const e = new PolicyEvaluator(
      engine(async () => ({ outcome: 'permit', determiningPolicies: ['p1'], obligations: [], errors: [] })),
    );
    await expect(e.evaluate(request)).resolves.toMatchObject({ outcome: 'permit', failClosed: false });
  });

  it('denies when the engine throws', async () => {
    const e = new PolicyEvaluator(
      engine(async () => {
        throw new Error('boom');
      }),
    );
    await expect(e.evaluate(request)).resolves.toMatchObject({ outcome: 'deny', failClosed: true });
  });

  it('denies when the engine reports an evaluation error, even alongside a permit', async () => {
    const e = new PolicyEvaluator(
      engine(async () => ({
        outcome: 'permit',
        determiningPolicies: ['p1'],
        obligations: [],
        errors: ['policy p7 failed'],
      })),
    );
    await expect(e.evaluate(request)).resolves.toMatchObject({
      outcome: 'deny',
      errors: ['policy p7 failed'],
    });
  });

  it('denies when the engine does not answer in time', async () => {
    const e = new PolicyEvaluator(
      engine(() => new Promise(() => undefined)),
      20,
    );
    await expect(e.evaluate(request)).resolves.toMatchObject({
      outcome: 'deny',
      errors: ['policy evaluation timed out'],
    });
  });

  it('denies an outcome outside the vocabulary', async () => {
    const e = new PolicyEvaluator(
      engine(async () => ({
        outcome: 'allow' as never,
        determiningPolicies: [],
        obligations: [],
        errors: [],
      })),
    );
    await expect(e.evaluate(request)).resolves.toMatchObject({ outcome: 'deny', failClosed: true });
  });

  it('ships with a deny-all engine until an engine is approved', async () => {
    await expect(new PolicyEvaluator(new DenyAllPolicyEngine()).evaluate(request)).resolves.toMatchObject({
      outcome: 'deny',
      determiningPolicies: ['prudent:no-engine-configured'],
    });
  });
});
