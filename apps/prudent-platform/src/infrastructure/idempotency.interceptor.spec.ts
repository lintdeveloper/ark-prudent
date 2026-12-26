import { describe, expect, it } from 'vitest';
import { ApiException } from './api-exception';
import { readIdempotencyKey, requestFingerprint } from './idempotency.interceptor';

const base = {
  method: 'POST',
  path: '/v1/transactions/a/close',
  query: {},
  actor: 'user-1',
  body: { reason: 'Repaid' },
};

describe('requestFingerprint', () => {
  it('is the same for the same request, whatever the order of its keys', () => {
    expect(requestFingerprint(base)).toBe(
      requestFingerprint({ ...base, method: 'post', body: { reason: 'Repaid' } }),
    );
    expect(requestFingerprint({ ...base, body: { a: 1, b: 2 } })).toBe(
      requestFingerprint({ ...base, body: { b: 2, a: 1 } }),
    );
  });

  it('differs on every dimension that makes two requests different', () => {
    const one = requestFingerprint(base);
    for (const other of [
      { ...base, method: 'PATCH' },
      { ...base, path: '/v1/transactions/b/close' },
      { ...base, query: { x: '1' } },
      { ...base, actor: 'user-2' },
      { ...base, body: { reason: 'Repaid in full' } },
      { ...base, body: undefined },
    ])
      expect(requestFingerprint(other), JSON.stringify(other)).not.toBe(one);
  });

  it('refuses a number JSON cannot carry exactly as the client error it is, not a 500', () => {
    for (const body of [JSON.parse('{"amount":12345678901234567890}'), JSON.parse('{"x":1e400}')]) {
      let thrown: unknown;
      try {
        requestFingerprint({ ...base, body: body as unknown });
      } catch (e) {
        thrown = e;
      }
      expect(thrown).toBeInstanceOf(ApiException);
      expect((thrown as ApiException).code).toBe('validation_failed');
    }
  });
});

describe('readIdempotencyKey', () => {
  it('passes a request without the header through, and accepts 1 to 128 visible characters', () => {
    expect(readIdempotencyKey(undefined)).toBeUndefined();
    expect(readIdempotencyKey('a')).toBe('a');
    expect(readIdempotencyKey('k'.repeat(128))).toBe('k'.repeat(128));
    expect(readIdempotencyKey('018f4be0-0000-7000-8000-000000000001')).toBe(
      '018f4be0-0000-7000-8000-000000000001',
    );
  });

  it('refuses an empty, overlong, spaced, non-ASCII or repeated key instead of ignoring it', () => {
    for (const bad of ['', 'k'.repeat(129), 'a b', 'clé', ['a', 'b']]) {
      expect(() => readIdempotencyKey(bad), JSON.stringify(bad)).toThrow(ApiException);
      try {
        readIdempotencyKey(bad);
      } catch (e) {
        expect((e as ApiException).code).toBe('validation_failed');
      }
    }
  });
});
