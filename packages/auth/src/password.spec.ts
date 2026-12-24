import { describe, expect, it } from 'vitest';
import { generateOpaqueToken, hashOpaqueToken } from './opaque-token';
import { hashPassword, verifyPassword } from './password';

describe('password hashing', () => {
  it('uses Argon2id at m=19456 KiB, t=2, p=1, and verifies only the right password', async () => {
    const hash = await hashPassword('correct horse battery staple');
    expect(hash.startsWith('$argon2id$v=19$m=19456,t=2,p=1$')).toBe(true);
    expect(await verifyPassword({ hash, password: 'correct horse battery staple' })).toBe(true);
    expect(await verifyPassword({ hash, password: 'correct horse battery stapl' })).toBe(false);
  });

  it('salts each hash, and treats a malformed stored hash as a failed check, not an error', async () => {
    expect(await hashPassword('same password here')).not.toBe(await hashPassword('same password here'));
    expect(await verifyPassword({ hash: 'not-a-hash', password: 'anything at all' })).toBe(false);
  });
});

describe('opaque link tokens', () => {
  it('are 256-bit base64url and unique, and only a hash of the exact token matches', () => {
    const a = generateOpaqueToken();
    expect(a).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(generateOpaqueToken()).not.toBe(a);
    expect(hashOpaqueToken(a)).toMatch(/^[0-9a-f]{64}$/);
    expect(hashOpaqueToken(a)).toBe(hashOpaqueToken(a));
    expect(hashOpaqueToken(a)).not.toBe(hashOpaqueToken(`${a}x`));
  });
});
