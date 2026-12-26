import { describe, expect, it } from 'vitest';
import { clientIpFrom, safeReturnTo, sameOrigin } from './request-checks.js';

describe('safeReturnTo: never an open redirect', () => {
  it.each([
    ['/transactions/tx-1', '/transactions/tx-1'],
    ['/reports?status=submitted', '/reports?status=submitted'],
  ])('keeps a path on this portal: %s', (input, out) => expect(safeReturnTo(input)).toBe(out));

  it.each([
    ['absolute URL', 'https://evil.example/x'],
    ['protocol-relative', '//evil.example'],
    ['backslash', '/\\evil.example'],
    ['tab trick', '/\t/evil.example'],
    ['newline', '/\n/evil.example'],
    ['DEL', '/\u007f/x'],
    ['no leading slash', 'transactions'],
    ['back into the auth handlers', '/auth/sign-out'],
    ['too long', `/${'a'.repeat(600)}`],
    ['empty', ''],
    ['not a string', 42],
  ])('refuses %s', (_name, input) => expect(safeReturnTo(input)).toBe('/'));
});

describe('sameOrigin: a form post must come from this portal', () => {
  it('accepts the same host', () => expect(sameOrigin('https://admin.example', 'admin.example')).toBe(true));
  it('compares the port too', () =>
    expect(sameOrigin('http://127.0.0.1:3102', '127.0.0.1:3101')).toBe(false));
  it('refuses another host', () => expect(sameOrigin('https://evil.example', 'admin.example')).toBe(false));
  it('refuses a missing Origin', () => expect(sameOrigin(null, 'admin.example')).toBe(false));
  it('refuses "null" (sandboxed iframe, file://)', () =>
    expect(sameOrigin('null', 'admin.example')).toBe(false));
  it('refuses a missing Host', () => expect(sameOrigin('https://admin.example', null)).toBe(false));
});

describe('clientIpFrom: only the hop our own proxy appended', () => {
  it('takes the LAST X-Forwarded-For entry, not a client-chosen first one', () =>
    expect(clientIpFrom('6.6.6.6, 10.0.0.1, 203.0.113.7', null)).toBe('203.0.113.7'));
  it('falls back to X-Real-IP', () => expect(clientIpFrom(null, ' 203.0.113.9 ')).toBe('203.0.113.9'));
  it('accepts IPv6', () => expect(clientIpFrom('2001:db8::1', null)).toBe('2001:db8::1'));
  it.each(['evil.example', '1.2.3.4; DROP', 'x'.repeat(70)])(
    'refuses something that is not an address: %s',
    (v) => expect(clientIpFrom(v, null)).toBeUndefined(),
  );
  it('is undefined with no headers', () => expect(clientIpFrom(null, null)).toBeUndefined());
});
