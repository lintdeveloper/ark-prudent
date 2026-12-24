import { describe, expect, it } from 'vitest';
import { ApiException } from '../../../../infrastructure/api-exception';
import { Invitation } from './invitation.aggregate';

const NOW = new Date('2026-12-26T09:00:00Z');
const later = (hours: number) => new Date(NOW.getTime() + hours * 3_600_000);
const issue = (over: Partial<Parameters<typeof Invitation.issue>[0]> = {}) =>
  Invitation.issue({
    tenantId: '0193f1a2-0000-7000-8000-00000000e002',
    email: '  Ada@Example.COM ',
    displayName: ' Ada ',
    organization: { id: '0193f1a2-0000-7000-8000-00000000e003', type: 'investor' },
    role: 'investor',
    tokenHash: 'a'.repeat(64),
    invitedByUserId: '0193f1a2-0000-7000-8000-00000000e004',
    now: NOW,
    ...over,
  });
const codeOf = (fn: () => unknown) => {
  try {
    fn();
    return 'ok';
  } catch (e) {
    return e instanceof ApiException ? e.code : 'other';
  }
};

describe('Invitation', () => {
  it('is issued pending for 72 hours, with a normalised email', () => {
    const s = issue().toSnapshot();
    expect(s).toMatchObject({ status: 'pending', email: 'ada@example.com', displayName: 'Ada' });
    expect(s.expiresAt).toEqual(later(72));
  });

  it('refuses a role that does not fit the organization type', () => {
    expect(codeOf(() => issue({ role: 'prudent_admin' }))).toBe('role_mismatch_type');
    expect(codeOf(() => issue({ organization: { id: 'x', type: 'prudent' }, role: 'investee' }))).toBe(
      'role_mismatch_type',
    );
    expect(
      codeOf(() => issue({ organization: { id: 'x', type: 'prudent' }, role: 'prudent_verifier' })),
    ).toBe('ok');
  });

  it('reads as expired once its time passes, without storing a new status', () => {
    const inv = issue();
    expect(inv.statusAt(later(71))).toBe('pending');
    expect(inv.statusAt(later(72))).toBe('expired');
    expect(inv.toSnapshot().status).toBe('pending');
  });

  it('revives an expired invitation on resend, with a new link and a new 72 hours', () => {
    const inv = issue();
    inv.resend('b'.repeat(64), 'user-9', later(100));
    expect(inv.statusAt(later(100))).toBe('pending');
    expect(inv.toSnapshot()).toMatchObject({ tokenHash: 'b'.repeat(64), expiresAt: later(172) });
  });

  it('cannot be resent or revoked once revoked or accepted', () => {
    const revoked = issue();
    revoked.revoke('0193f1a2-0000-7000-8000-00000000e004', later(1));
    expect(revoked.toSnapshot()).toMatchObject({ status: 'revoked', revokedAt: later(1) });
    expect(codeOf(() => revoked.resend('c'.repeat(64), 'user-9', later(2)))).toBe('invitation_not_pending');
    expect(codeOf(() => revoked.revoke('x', later(2)))).toBe('invitation_not_pending');

    const accepted = Invitation.fromPersistence({
      ...issue().toSnapshot(),
      status: 'accepted',
      acceptedUserId: 'u',
      acceptedAt: NOW,
    });
    expect(codeOf(() => accepted.resend('c'.repeat(64), 'user-9', later(2)))).toBe('invitation_not_pending');
  });

  it('raises one event per change, named for the audit trail, and none for a refused change', () => {
    const inv = issue();
    inv.resend('b'.repeat(64), 'user-9', later(1));
    inv.revoke('user-8', later(2));
    expect(codeOf(() => inv.revoke('user-8', later(3)))).toBe('invitation_not_pending');
    const id = inv.id.value;
    expect(inv.pullDomainEvents().map((e) => [e.getEventName(), e.payload])).toEqual([
      [
        'invitation.created',
        {
          invitationId: id,
          organizationId: '0193f1a2-0000-7000-8000-00000000e003',
          role: 'investor',
          invitedByUserId: '0193f1a2-0000-7000-8000-00000000e004',
        },
      ],
      ['invitation.resent', { invitationId: id, resentByUserId: 'user-9' }],
      ['invitation.revoked', { invitationId: id, revokedByUserId: 'user-8' }],
    ]);
    expect(inv.updatedAt).toEqual(later(2));
    expect(Invitation.fromPersistence(inv.toSnapshot()).pullDomainEvents()).toEqual([]);
  });
});
