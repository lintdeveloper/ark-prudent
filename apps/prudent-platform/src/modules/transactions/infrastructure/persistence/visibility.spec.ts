import { describe, expect, it } from 'vitest';
import type { Member } from '../../../organizations/domain/membership';
import { visibleGrants, visibleTransactions } from './visibility';

const ORG = '0193f1a2-0000-7000-8000-000000000c01';
const member = (type: 'prudent' | 'investor' | 'investee'): Member => ({
  userId: 'u',
  externalId: 's',
  displayName: 'd',
  role: type === 'prudent' ? 'prudent_admin' : type === 'investor' ? 'investor' : 'investee',
  organization: { id: ORG, type, name: 'n', status: 'active', createdAt: '2026-01-01T00:00:00.000Z' },
});

describe('record-level visibility predicates', () => {
  it('gives Prudent the whole book', () => {
    expect(visibleTransactions(member('prudent')).sql).toBe('(TRUE)');
  });

  it('scopes an investee to transactions it owns, bound as a parameter', () => {
    const q = visibleTransactions(member('investee'));
    expect(q.sql).toContain('t.investee_org_id = ');
    expect(q.values).toEqual([ORG]);
  });

  it('scopes an investor through an ACTIVE, in-window access grant, not through tenant membership', () => {
    const q = visibleTransactions(member('investor'));
    expect(q.sql).toMatch(/transaction_access_grants g/);
    expect(q.sql).toMatch(/g\.status = 'active'/);
    expect(q.sql).toMatch(/g\.effective_from <= now\(\)/);
    expect(q.sql).toMatch(/g\.effective_to IS NULL OR g\.effective_to > now\(\)/);
    // Both clauses are bound to the member's own organization, never to anything else.
    expect(q.values).toEqual([ORG, ORG]);
  });

  it("keeps an investor's sight of a CLOSED transaction only through a grant ended BY the closure (ADR-033)", () => {
    const q = visibleTransactions(member('investor'));
    expect(q.sql).toMatch(/t\.status = 'closed' AND EXISTS/);
    expect(q.sql).toMatch(/g\.status = 'ended'\s+AND g\.end_kind = 'transaction_closed'/);
  });

  it('is always parenthesised, so an appended AND cannot be captured by an OR inside it', () => {
    for (const k of ['prudent', 'investor', 'investee'] as const) {
      expect(visibleTransactions(member(k)).sql).toMatch(/^\(.*\)$/s);
      expect(visibleGrants(member(k)).sql).toMatch(/^\(.*\)$/s);
    }
  });

  it('shows an investor only its own grant, and an investee every grant on its transactions', () => {
    expect(visibleGrants(member('investor')).sql).toContain('g.investor_org_id = ');
    expect(visibleGrants(member('investee')).sql).toContain('g.investee_org_id = ');
  });
});
