import { describe, expect, it } from 'vitest';
import { can, workedOn, type Permission, canRespond } from './permissions.js';

const prudent = (role: string) => ({ type: 'prudent' as const, role });
const ROLES = ['prudent_admin', 'prudent_analyst', 'prudent_verifier'] as const;

/**
 * The API's guards, row by row (apps/prudent-platform: each command handler's require* call).
 * A change to this table is a change to who may do what: it must match a change in the API.
 */
const EXPECTED: Record<Permission, readonly (typeof ROLES)[number][]> = {
  draftReport: ['prudent_admin', 'prudent_analyst'],
  editReport: ['prudent_admin', 'prudent_analyst'],
  attachEvidence: ['prudent_admin', 'prudent_analyst'],
  amendReport: ['prudent_admin', 'prudent_analyst'],
  withdrawRecommendation: ['prudent_admin', 'prudent_analyst'],
  raiseAlert: ['prudent_admin', 'prudent_analyst'],
  runAlertRules: ['prudent_admin'],
  setMilestone: ['prudent_admin', 'prudent_analyst'],
  changeMilestone: ['prudent_admin', 'prudent_analyst'],
  openTransaction: ['prudent_admin', 'prudent_analyst'],
  amendTransaction: ['prudent_admin', 'prudent_analyst'],
  closeTransaction: ['prudent_admin'],
  reverseRepayment: ['prudent_admin'],
  recordOrganization: ['prudent_admin', 'prudent_analyst'],
  organizationStatus: ['prudent_admin'],
  manageInvitations: ['prudent_admin'],
  manageMembers: ['prudent_admin'],
  readAudit: ['prudent_admin'],
  submitReport: ['prudent_admin', 'prudent_analyst'],
  publishReport: ['prudent_admin', 'prudent_verifier'],
  returnReport: ['prudent_admin', 'prudent_verifier'],
  acknowledgeAlert: ['prudent_admin', 'prudent_analyst', 'prudent_verifier'],
  resolveAlert: ['prudent_admin', 'prudent_analyst', 'prudent_verifier'],
  recordRepayment: ['prudent_admin', 'prudent_analyst'],
  addRecommendation: ['prudent_admin', 'prudent_analyst'],
  completeRecommendation: ['prudent_admin', 'prudent_analyst'],
};

describe('canRespond', () => {
  const open = { status: 'open', response: null };
  it('lets the investee answer an open recommendation it has not answered', () =>
    expect(canRespond({ type: 'investee' }, open)).toBe(true));
  it.each([
    ['a second time', { type: 'investee' as const }, { status: 'open', response: { text: 'x' } }],
    ['once it is closed', { type: 'investee' as const }, { status: 'done', response: null }],
    ['as the investor', { type: 'investor' as const }, open],
    ['as Prudent', { type: 'prudent' as const }, open],
  ])('refuses %s', (_, viewer, r) => expect(canRespond(viewer, r)).toBe(false));
});

describe('can', () => {
  for (const [permission, allowed] of Object.entries(EXPECTED) as [Permission, readonly string[]][]) {
    it.each(ROLES)(`${permission}: %s`, (role) =>
      expect(can(prudent(role), permission)).toBe(allowed.includes(role)),
    );
  }

  it('never lets an investor or investee act, whatever their role string says', () => {
    for (const permission of Object.keys(EXPECTED) as Permission[]) {
      expect(can({ type: 'investor', role: 'prudent_admin' }, permission)).toBe(false);
      expect(can({ type: 'investee', role: 'investee' }, permission)).toBe(false);
    }
  });
});

describe('workedOn (maker-checker)', () => {
  const report = { contributors: [{ id: 'user-analyst', name: 'Prudent Analyst' }] };
  const sameName = { contributors: [{ id: 'user-analyst', name: 'Same Name' }] };
  it('matches by id', () => expect(workedOn(report, { userId: 'user-analyst' })).toBe(true));
  it('does not match someone else who happens to share the name', () =>
    expect(workedOn(sameName, { userId: 'user-verifier' })).toBe(false));
});
