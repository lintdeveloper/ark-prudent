import { describe, expect, it } from 'vitest';
import { sealSession, unsealSession } from './session-seal.js';

const SECRET = 'a-test-secret-that-is-at-least-32-characters';
const NOW = new Date('2026-12-26T12:00:00.000Z');
const payload = { token: 'tok_abc', expiresAt: '2026-12-26T13:00:00.000Z' };

describe('session cookie seal', () => {
  it('round-trips a payload under the same secret', () => {
    expect(unsealSession(sealSession(payload, SECRET), SECRET, NOW)).toEqual(payload);
  });

  it('is unreadable: the token does not appear in the cookie', () => {
    expect(sealSession(payload, SECRET)).not.toContain('tok_abc');
  });

  it('seals the same payload differently each time (fresh IV)', () => {
    expect(sealSession(payload, SECRET)).not.toBe(sealSession(payload, SECRET));
  });

  it("refuses another portal's cookie: a different secret", () => {
    expect(unsealSession(sealSession(payload, SECRET), `${SECRET}-other`, NOW)).toBeUndefined();
  });

  it('refuses any altered part (iv, body, tag)', () => {
    const sealed = sealSession(payload, SECRET);
    for (const i of [1, 2, 3]) {
      const parts = sealed.split('.');
      const p = parts[i]!;
      parts[i] = (p[0] === 'A' ? 'B' : 'A') + p.slice(1);
      expect(unsealSession(parts.join('.'), SECRET, NOW), `part ${i}`).toBeUndefined();
    }
  });

  it('refuses an expired session, and one expiring exactly now', () => {
    const sealed = sealSession(payload, SECRET);
    expect(unsealSession(sealed, SECRET, new Date('2026-12-26T13:00:00.000Z'))).toBeUndefined();
    expect(unsealSession(sealed, SECRET, new Date('2026-12-27T00:00:00.000Z'))).toBeUndefined();
  });

  it('refuses an unparseable expiry rather than treating it as "never"', () => {
    expect(
      unsealSession(sealSession({ token: 't', expiresAt: 'not a date' }, SECRET), SECRET, NOW),
    ).toBeUndefined();
  });

  it('never throws on garbage: it reads as no session', () => {
    for (const bad of [
      undefined,
      '',
      'v1',
      'v2.a.b.c',
      'v1.a.b',
      'v1.!!.!!.!!',
      'v1....',
      `v1.${'A'.repeat(5000)}.x.y`,
    ])
      expect(unsealSession(bad, SECRET, NOW)).toBeUndefined();
  });
});
