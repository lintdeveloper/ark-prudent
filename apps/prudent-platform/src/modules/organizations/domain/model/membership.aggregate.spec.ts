import { describe, expect, it } from 'vitest';
import { ApiException } from '../../../../infrastructure/api-exception';
import { type MembershipSnapshot, OrganizationMembership } from './membership.aggregate';

const ADMIN = '018f4be0-0000-7000-8000-00000000000a';
const PERSON = '018f4be0-0000-7000-8000-00000000000b';
const snapshot = (s: Partial<MembershipSnapshot> = {}): MembershipSnapshot => ({
  id: '018f4be0-0000-7000-8000-00000000000c',
  userId: PERSON,
  organizationId: '018f4be0-0000-7000-8000-00000000000d',
  organizationType: 'prudent',
  role: 'prudent_analyst',
  status: 'active',
  statusReason: null,
  statusChangedByUserId: null,
  ...s,
});
const m = (s?: Partial<MembershipSnapshot>) => OrganizationMembership.fromPersistence(snapshot(s));
function failure(fn: () => void): ApiException {
  try {
    fn();
  } catch (e) {
    if (e instanceof ApiException) return e;
    throw e;
  }
  throw new Error('expected a refusal');
}

describe('OrganizationMembership', () => {
  it('is suspended, reactivated and ended with a reason, each recorded as an event', () => {
    const x = m();
    x.suspend('On leave', ADMIN);
    expect(x.grantsAccess).toBe(false);
    expect(x.toSnapshot()).toMatchObject({
      status: 'suspended',
      statusReason: 'On leave',
      statusChangedByUserId: ADMIN,
    });
    x.reactivate('Back', ADMIN);
    expect(x.grantsAccess).toBe(true);
    x.end('Left Prudent', ADMIN);
    expect(
      x.pullDomainEvents().map((e) => [e.getEventName(), (e.payload as { reason: string }).reason]),
    ).toEqual([
      ['membership.suspended', 'On leave'],
      ['membership.reactivated', 'Back'],
      ['membership.ended', 'Left Prudent'],
    ]);
  });

  it('never changes once ended', () => {
    const ended = m({ status: 'ended' });
    expect(failure(() => ended.reactivate('r', ADMIN)).code).toBe('membership_ended');
    expect(failure(() => ended.changeRole('prudent_verifier', 'r', ADMIN)).code).toBe('membership_ended');
  });

  it('is never changed by the person it belongs to', () => {
    expect(failure(() => m().suspend('r', PERSON)).code).toBe('membership_self_change');
    expect(failure(() => m().changeRole('prudent_admin', 'r', PERSON)).code).toBe('membership_self_change');
  });

  it('refuses a change that changes nothing', () => {
    expect(failure(() => m({ status: 'suspended' }).suspend('r', ADMIN)).code).toBe(
      'membership_status_unchanged',
    );
    expect(failure(() => m().reactivate('r', ADMIN)).code).toBe('membership_status_unchanged');
    expect(failure(() => m().changeRole('prudent_analyst', 'r', ADMIN)).code).toBe(
      'membership_status_unchanged',
    );
  });

  it("changes a role only to one its organization's people may hold", () => {
    const x = m();
    x.changeRole('prudent_verifier', 'Moved to review', ADMIN);
    expect(x.pullDomainEvents()[0]!.payload).toMatchObject({
      from: 'prudent_analyst',
      to: 'prudent_verifier',
    });
    expect(failure(() => m().changeRole('investor', 'r', ADMIN)).details.fields?.[0]?.field).toBe('role');
    expect(
      failure(() =>
        m({ organizationType: 'investor', role: 'investor' }).changeRole('prudent_admin', 'r', ADMIN),
      ).code,
    ).toBe('validation_failed');
  });
});
