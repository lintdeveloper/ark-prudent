import { describe, expect, it } from 'vitest';
import { type GovernedAction, actionDigest } from './action-digest';
import { type DecisionForExecution, assertExecutionPermitted } from './execution-gate';

const action: GovernedAction = {
  tenantId: '0193f1a2-0000-7000-8000-000000000001',
  actionType: 'payments:payout.create',
  resource: { type: 'account', id: 'acct_ops' },
  params: { amount: '400000000', currency: 'NGN', beneficiary: 'ben_9' },
  principal: 'user-ada',
  agent: 'agt-ap',
};
const now = new Date('2026-12-24T10:00:00Z');
const decision = (over: Partial<DecisionForExecution> = {}): DecisionForExecution => ({
  decisionId: 'dec_1',
  outcome: 'permit',
  actionDigest: actionDigest(action),
  expiresAt: new Date(now.getTime() + 60_000),
  obligations: [],
  ...over,
});
const opts = { now, understoodObligations: new Set(['cap_amount']) };

describe('assertExecutionPermitted', () => {
  it('lets the exact permitted action through', () => {
    expect(() => assertExecutionPermitted(decision(), action, opts)).not.toThrow();
  });

  it('refuses when the amount was changed after the decision', () => {
    const changed = { ...action, params: { ...action.params, amount: '450000000' } };
    expect(() => assertExecutionPermitted(decision(), changed, opts)).toThrow(
      expect.objectContaining({ reason: 'action_changed' }),
    );
  });

  it('refuses a different principal using the same decision', () => {
    expect(() => assertExecutionPermitted(decision(), { ...action, principal: 'user-bola' }, opts)).toThrow(
      expect.objectContaining({ reason: 'action_changed' }),
    );
  });

  it('refuses outcomes that do not permit execution', () => {
    for (const outcome of ['deny', 'require_approval', 'require_step_up'] as const) {
      expect(() => assertExecutionPermitted(decision({ outcome }), action, opts)).toThrow(
        expect.objectContaining({ reason: 'outcome_does_not_permit' }),
      );
    }
  });

  it('refuses an expired decision', () => {
    expect(() => assertExecutionPermitted(decision({ expiresAt: now }), action, opts)).toThrow(
      expect.objectContaining({ reason: 'decision_expired' }),
    );
  });

  it('refuses a restrict whose obligation the enforcer does not understand', () => {
    const d = decision({
      outcome: 'restrict',
      obligations: [{ type: 'redact_fields', fields: ['hiv_status'] }],
    });
    expect(() => assertExecutionPermitted(d, action, opts)).toThrow(
      expect.objectContaining({ reason: 'obligation_not_understood' }),
    );
    const ok = decision({ outcome: 'restrict', obligations: [{ type: 'cap_amount', max: '100' }] });
    expect(() => assertExecutionPermitted(ok, action, opts)).not.toThrow();
  });
});
