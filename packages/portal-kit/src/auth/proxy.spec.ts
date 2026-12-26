import { describe, expect, it } from 'vitest';
import { proxyDecision } from './proxy.js';

describe('proxyDecision', () => {
  it('sends a visitor with no cookie to sign-in, remembering where they were going', () =>
    expect(proxyDecision('/transactions/tx-1', '?tab=reports', false)).toEqual({
      noReferrer: false,
      redirectTo: '/sign-in?returnTo=%2Ftransactions%2Ftx-1%3Ftab%3Dreports',
    }));

  it('sends the home page to plain sign-in', () =>
    expect(proxyDecision('/', '', false).redirectTo).toBe('/sign-in'));

  it.each(['/sign-in', '/forgot-password', '/reset', '/invite', '/auth/expired', '/api/health'])(
    'lets %s through without a cookie',
    (p) => expect(proxyDecision(p, '', false).redirectTo).toBeUndefined(),
  );

  it('does not treat a lookalike of a public path as public', () => {
    expect(proxyDecision('/sign-in-admin', '', false).redirectTo).toBeDefined();
    expect(proxyDecision('/authority', '', false).redirectTo).toBeDefined();
  });

  it('lets any request with a cookie through: validity is the server’s call, not the proxy’s', () =>
    expect(proxyDecision('/transactions', '', true).redirectTo).toBeUndefined());

  it('keeps one-time link tokens out of the Referer header', () => {
    expect(proxyDecision('/reset', '?token=x', false).noReferrer).toBe(true);
    expect(proxyDecision('/invite', '?token=x', false).noReferrer).toBe(true);
    expect(proxyDecision('/sign-in', '', false).noReferrer).toBe(false);
  });
});
