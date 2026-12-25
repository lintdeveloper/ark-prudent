import { describe, expect, it } from 'vitest';
import { keyFor } from './s3-evidence-storage';

const TENANT = '018f4be0-0000-7000-8000-000000000001';
const SHA = 'ab'.repeat(32);

describe('keyFor', () => {
  it('files evidence under its tenant and hash', () => {
    expect(keyFor(TENANT, SHA)).toBe(`${TENANT}/ab/${SHA}`);
  });

  it('refuses anything that could address another tenant or another object', () => {
    expect(() => keyFor('../other', SHA)).toThrow(/tenant/);
    expect(() => keyFor(`${TENANT}/x`, SHA)).toThrow(/tenant/);
    expect(() => keyFor(TENANT, `${SHA.slice(2)}/x`)).toThrow(/sha256/);
    expect(() => keyFor(TENANT, SHA.toUpperCase())).toThrow(/sha256/);
  });
});
