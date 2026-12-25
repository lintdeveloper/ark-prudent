import { describe, expect, it } from 'vitest';
import { ApiException } from '../../../../infrastructure/api-exception';
import { Recommendation } from './recommendation.aggregate';

const T0 = new Date('2026-12-27T09:00:00Z');
const make = (over: Partial<Parameters<typeof Recommendation.record>[0]> = {}) =>
  Recommendation.record({
    tenantId: 't',
    transactionId: 'tx-alpha',
    alertId: 'alert-1',
    title: ' Close the procurement gap ',
    action: 'Procure the remaining 20 t before 15 January and share the warehouse receipts.',
    priority: 'high',
    responsibleParty: 'investee',
    dueDate: '2027-01-15',
    byUserId: 'user-analyst',
    now: T0,
    ...over,
  });
const failure = (fn: () => unknown) => {
  try {
    fn();
  } catch (e) {
    if (e instanceof ApiException) return { code: e.code, field: e.details.fields?.[0]?.field };
    throw e;
  }
  throw new Error('expected a refusal');
};

describe('Recommendation', () => {
  it('is recorded open, trimmed, naming who is responsible and by when', () => {
    const r = make();
    expect(r.toSnapshot()).toMatchObject({
      status: 'open',
      title: 'Close the procurement gap',
      dueDate: '2027-01-15',
    });
    expect(r.pullDomainEvents().map((e) => e.getEventName())).toEqual(['recommendation.recorded']);
  });

  it('needs a due date when the investee is responsible, and a title and action always', () => {
    expect(failure(() => make({ dueDate: null }))).toEqual({ code: 'validation_failed', field: 'dueDate' });
    expect(make({ responsibleParty: 'prudent', dueDate: null }).toSnapshot().dueDate).toBeNull();
    expect(failure(() => make({ title: '  ' })).field).toBe('title');
    expect(failure(() => make({ action: '' })).field).toBe('action');
  });

  it('takes the investee response once, and never after closing', () => {
    const r = make();
    expect(failure(() => r.respond('  ', 'user-alpha', T0)).field).toBe('response');
    r.respond('Agreed: the remaining 20 t is contracted.', 'user-alpha', T0);
    expect(r.toSnapshot()).toMatchObject({
      investeeResponse: 'Agreed: the remaining 20 t is contracted.',
      status: 'open',
    });
    expect(failure(() => r.respond('again', 'user-alpha', T0)).code).toBe('recommendation_already_answered');
    const closed = make();
    closed.withdraw('Superseded by a revised plan.', 'user-admin', T0);
    expect(failure(() => closed.respond('late', 'user-alpha', T0)).code).toBe('recommendation_not_open');
  });

  it('is closed by Prudent with a note or a reason, once', () => {
    const r = make();
    expect(failure(() => r.complete(' ', 'user-admin', T0)).field).toBe('note');
    r.complete('Receipts for 20 t seen at the 14 January visit.', 'user-admin', T0);
    expect(r.toSnapshot()).toMatchObject({ status: 'done', closedByUserId: 'user-admin' });
    expect(failure(() => r.withdraw('x', 'user-admin', T0)).code).toBe('recommendation_not_open');
    expect(failure(() => make().withdraw('', 'user-admin', T0)).field).toBe('reason');
  });
});
