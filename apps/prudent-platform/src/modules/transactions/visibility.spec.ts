import { describe, expect, it } from 'vitest';
import type { Member } from '../organizations/membership';
import { visibleGrants, visibleTransactions } from './visibility';

const ORG = '0193f1a2-0000-7000-8000-000000000c01';
const member = (kind: 'PRUDENT' | 'INVESTOR' | 'INVESTEE'): Member => ({
  userId: 'u',
  externalId: 's',
  displayName: 'd',
  role: kind === 'PRUDENT' ? 'prudent_admin' : kind === 'INVESTOR' ? 'investor' : 'investee',
  organization: { id: ORG, kind, name: 'n', status: 'active', createdAt: '2026-01-01T00:00:00.000Z' },
});

describe('record-level visibility predicates', () => {
  it('gives Prudent the whole book', () => {
    expect(visibleTransactions(member('PRUDENT')).sql).toBe('(TRUE)');
  });

  it('scopes an investee to transactions it owns, bound as a parameter', () => {
    const q = visibleTransactions(member('INVESTEE'));
    expect(q.sql).toContain('t.investee_org_id = ');
    expect(q.values).toEqual([ORG]);
  });

  it('scopes an investor through an ACTIVE, in-window access grant, not through tenant membership', () => {
    const q = visibleTransactions(member('INVESTOR'));
    expect(q.sql).toMatch(/transaction_access_grants g/);
    expect(q.sql).toMatch(/g\.status = 'active'/);
    expect(q.sql).toMatch(/g\.effective_from <= now\(\)/);
    expect(q.sql).toMatch(/g\.effective_to IS NULL OR g\.effective_to > now\(\)/);
    expect(q.values).toEqual([ORG]);
  });

  it('is always parenthesised, so an appended AND cannot be captured by an OR inside it', () => {
    for (const k of ['PRUDENT', 'INVESTOR', 'INVESTEE'] as const) {
      expect(visibleTransactions(member(k)).sql).toMatch(/^\(.*\)$/s);
      expect(visibleGrants(member(k)).sql).toMatch(/^\(.*\)$/s);
    }
  });

  it('shows an investor only its own grant, and an investee every grant on its transactions', () => {
    expect(visibleGrants(member('INVESTOR')).sql).toContain('g.investor_org_id = ');
    expect(visibleGrants(member('INVESTEE')).sql).toContain('g.investee_org_id = ');
  });
});
