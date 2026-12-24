import { describe, expect, it } from 'vitest';
import { type MembershipRow, evaluateMembership } from './membership';

const NOW = new Date('2026-12-24T12:00:00Z');
const row = (over: Partial<MembershipRow> = {}): MembershipRow => ({
  userId: '0193f1a2-0000-7000-8000-000000000a01',
  displayName: 'Investor A User',
  userStatus: 'active',
  membershipId: '0193f1a2-0000-7000-8000-000000000b01',
  membershipStatus: 'active',
  role: 'investor',
  effectiveFrom: new Date('2026-01-01T00:00:00Z'),
  effectiveTo: null,
  organizationId: '0193f1a2-0000-7000-8000-000000000c01',
  organizationKind: 'INVESTOR',
  organizationName: 'Investor A',
  organizationStatus: 'active',
  ...over,
});
const codeOf = (r: MembershipRow | undefined) => {
  const v = evaluateMembership('investor-a', r, NOW);
  return v.ok ? 'ok' : v.code;
};

describe('evaluateMembership', () => {
  it('takes the organization from the persisted membership', () => {
    const v = evaluateMembership('investor-a', row(), NOW);
    expect(v).toMatchObject({
      ok: true,
      member: {
        role: 'investor',
        organization: { id: '0193f1a2-0000-7000-8000-000000000c01', kind: 'INVESTOR' },
      },
    });
  });

  it('refuses an unknown user and a user with no membership', () => {
    expect(codeOf(undefined)).toBe('membership_required');
    expect(
      codeOf(row({ membershipId: null, organizationId: null, role: null, organizationKind: null })),
    ).toBe('membership_required');
  });

  it('refuses suspended and ended memberships, suspended users and suspended organizations', () => {
    expect(codeOf(row({ membershipStatus: 'suspended' }))).toBe('membership_inactive');
    expect(codeOf(row({ membershipStatus: 'ended' }))).toBe('membership_inactive');
    expect(codeOf(row({ userStatus: 'suspended' }))).toBe('membership_inactive');
    expect(codeOf(row({ organizationStatus: 'suspended' }))).toBe('membership_inactive');
  });

  it('honours the effective window (dates may arrive as strings from the driver)', () => {
    expect(codeOf(row({ effectiveFrom: '2027-01-01T00:00:00Z' }))).toBe('membership_inactive');
    expect(codeOf(row({ effectiveTo: '2026-12-24T12:00:00Z' }))).toBe('membership_inactive');
    expect(codeOf(row({ effectiveTo: '2026-12-25T00:00:00Z' }))).toBe('ok');
  });

  it('takes the role from the membership: a session carries none, so nothing can claim another', () => {
    const v = evaluateMembership(
      'investor-a',
      row({ role: 'prudent_admin', organizationKind: 'PRUDENT' }),
      NOW,
    );
    expect(v).toMatchObject({
      ok: true,
      member: { role: 'prudent_admin', organization: { kind: 'PRUDENT' } },
    });
  });
});
