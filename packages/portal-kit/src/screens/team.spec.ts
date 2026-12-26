import { describe, expect, it } from 'vitest';
import { memberMoves, ROLES_FOR } from './team.js';

describe('memberMoves', () => {
  it('offers suspend or end to an active member, reactivate or end to a suspended one, nothing once ended', () => {
    expect(memberMoves('active')).toEqual(['suspend', 'end']);
    expect(memberMoves('suspended')).toEqual(['reactivate', 'end']);
    expect(memberMoves('ended')).toEqual([]);
  });
});

describe('ROLES_FOR', () => {
  it('offers only the roles an organisation of that type can hold', () => {
    expect(ROLES_FOR.prudent).toEqual(['prudent_admin', 'prudent_analyst', 'prudent_verifier']);
    expect(ROLES_FOR.investor).toEqual(['investor']);
    expect(ROLES_FOR.investee).toEqual(['investee']);
  });
});
