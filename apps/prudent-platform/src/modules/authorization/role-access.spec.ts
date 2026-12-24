import { describe, expect, it } from 'vitest';
import { evaluateRole, evaluateRouteAccess } from './role-access';

describe('evaluateRouteAccess', () => {
  it('allows public routes without a session', () => {
    expect(evaluateRouteAccess({ isPublic: true, requirement: undefined }, false)).toBe('allow');
  });

  it('refuses a protected route that forgot to declare who may call it (default-deny)', () => {
    expect(evaluateRouteAccess({ isPublic: false, requirement: undefined }, true)).toBe('deny_undeclared');
    expect(evaluateRouteAccess({ isPublic: false, requirement: [] }, true)).toBe('deny_undeclared');
  });

  it('needs a session before anything else, and a membership unless the route is session-only', () => {
    expect(evaluateRouteAccess({ isPublic: false, requirement: 'member' }, false)).toBe(
      'deny_unauthenticated',
    );
    expect(evaluateRouteAccess({ isPublic: false, requirement: 'session' }, true)).toBe('allow');
    expect(evaluateRouteAccess({ isPublic: false, requirement: 'member' }, true)).toBe('needs_member');
    expect(evaluateRouteAccess({ isPublic: false, requirement: ['investor'] }, true)).toBe('needs_member');
  });
});

describe('evaluateRole (from the membership, never the token)', () => {
  it('requires one of the declared roles', () => {
    expect(evaluateRole(['investor'], 'investor')).toBe('allow');
    expect(evaluateRole(['investor'], 'investee')).toBe('deny_role');
    expect(evaluateRole(['prudent_admin'], 'prudent_analyst')).toBe('deny_role');
  });

  it('admits any role when the route asks only for a member', () => {
    expect(evaluateRole('member', 'investee')).toBe('allow');
  });
});
