import { describe, expect, it } from 'vitest';
import { contentSecurityPolicy, newNonce, proxyDecision, servesItsOwnPolicy } from './proxy.js';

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

describe('contentSecurityPolicy', () => {
  const directive = (policy: string, name: string) =>
    policy
      .split('; ')
      .find((d) => d.startsWith(`${name} `))
      ?.slice(name.length + 1);

  it('runs only scripts carrying this response nonce, never inline or eval in production', () => {
    const policy = contentSecurityPolicy('bm9uY2U=', { development: false });
    expect(directive(policy, 'script-src')).toBe("'self' 'nonce-bm9uY2U=' 'strict-dynamic'");
    expect(policy).not.toContain('unsafe-eval');
    expect(directive(policy, 'script-src')).not.toContain('unsafe-inline');
  });

  it('frames nowhere, loads no plugins, and pins the base URL and form targets', () => {
    const policy = contentSecurityPolicy('n', { development: false });
    expect(directive(policy, 'frame-ancestors')).toBe("'none'");
    expect(directive(policy, 'object-src')).toBe("'none'");
    expect(directive(policy, 'base-uri')).toBe("'none'");
    expect(directive(policy, 'form-action')).toBe("'self'");
    expect(directive(policy, 'default-src')).toBe("'self'");
    expect(policy.split('; ')).toContain('upgrade-insecure-requests');
  });

  it('adds eval and drops the HTTPS upgrade only for next dev', () => {
    const policy = contentSecurityPolicy('n', { development: true });
    expect(directive(policy, 'script-src')).toContain("'unsafe-eval'");
    expect(policy).not.toContain('upgrade-insecure-requests');
  });
});

describe('newNonce', () => {
  it('is 128 bits of base64 and different every time', () => {
    const seen = new Set(Array.from({ length: 200 }, () => newNonce()));
    expect(seen.size).toBe(200);
    for (const n of seen) expect(n).toMatch(/^[A-Za-z0-9+/]{22}==$/);
  });
});

describe('servesItsOwnPolicy', () => {
  it('leaves an evidence download its own sandbox policy, and gives every page the page policy', () => {
    expect(servesItsOwnPolicy('/reports/r1/evidence/e1')).toBe(true);
    expect(servesItsOwnPolicy('/reports/r1')).toBe(false);
    expect(servesItsOwnPolicy('/reports/r1/evidence')).toBe(false);
    expect(servesItsOwnPolicy('/reports/r1/evidence/e1/x')).toBe(false);
    expect(servesItsOwnPolicy('/sign-in')).toBe(false);
    expect(servesItsOwnPolicy('/audit/export')).toBe(true);
    expect(servesItsOwnPolicy('/audit')).toBe(false);
  });
});
