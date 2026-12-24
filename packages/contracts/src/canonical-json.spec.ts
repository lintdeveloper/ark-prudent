import { describe, expect, it } from 'vitest';
import { CanonicalJsonError, canonicalJson, digestOf } from './canonical-json';

describe('canonicalJson', () => {
  it('sorts keys at every depth and drops undefined members', () => {
    expect(canonicalJson({ b: 1, a: { d: [1, { z: true, y: null }], c: undefined } })).toBe(
      '{"a":{"d":[1,{"y":null,"z":true}]},"b":1}',
    );
  });

  it('is insensitive to key insertion order, so two parties agree on a digest', () => {
    expect(digestOf({ amount: '400000000', currency: 'NGN' })).toBe(
      digestOf({ currency: 'NGN', amount: '400000000' }),
    );
  });

  it('pins a golden digest so a serialisation change cannot pass silently', () => {
    // Computed independently: printf '{"action":"payments:payout.create","amount":"400000000"}' | shasum -a 256
    expect(digestOf({ amount: '400000000', action: 'payments:payout.create' })).toBe(
      'sha256:f29425f674d349775e8e81d9a113227c4fc92be342e152d83201b13ac191d961',
    );
  });

  it('refuses values that cannot be represented exactly', () => {
    expect(() => canonicalJson({ n: Number.NaN })).toThrow(CanonicalJsonError);
    expect(() => canonicalJson({ n: 2 ** 60 })).toThrow(/safe range/);
    expect(() => canonicalJson({ n: 10n })).toThrow(CanonicalJsonError);
    expect(() => canonicalJson({ m: new Map() })).toThrow(/plain objects/);
  });
});
