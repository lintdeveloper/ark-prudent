import { describe, expect, it } from 'vitest';
import { evaluateRouteAccess } from './role-access';

describe('evaluateRouteAccess', () => {
  it('allows public routes without an actor', () => {
    expect(evaluateRouteAccess({ isPublic: true, requiredRoles: undefined }, undefined)).toBe('allow');
  });

  it('refuses a protected route that forgot to declare roles (default-deny)', () => {
    expect(evaluateRouteAccess({ isPublic: false, requiredRoles: undefined }, ['platform_admin'])).toBe(
      'deny_undeclared',
    );
  });

  it('admits any authenticated actor only when the route says so', () => {
    expect(evaluateRouteAccess({ isPublic: false, requiredRoles: '*' }, [])).toBe('allow');
    expect(evaluateRouteAccess({ isPublic: false, requiredRoles: '*' }, undefined)).toBe(
      'deny_unauthenticated',
    );
  });

  it('requires one of the declared roles', () => {
    const route = { isPublic: false, requiredRoles: ['investor'] as const };
    expect(evaluateRouteAccess(route, ['investor'])).toBe('allow');
    expect(evaluateRouteAccess(route, ['investee'])).toBe('deny_role');
    expect(evaluateRouteAccess(route, undefined)).toBe('deny_unauthenticated');
  });
});
