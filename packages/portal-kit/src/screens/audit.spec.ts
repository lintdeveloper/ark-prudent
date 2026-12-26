import { describe, expect, it } from 'vitest';
import { sealingText } from './audit.js';

const base = {
  configured: true,
  seals: 3,
  sealedThrough: '41',
  sealedAt: '2026-12-26T09:15:02.000Z',
  unsealed: 0,
};

describe('sealingText (ADR-039)', () => {
  it('says how far the trail is sealed, and how many entries await the next seal', () => {
    expect(sealingText(base)).toBe(
      'Sealed through entry 41 at 2026-12-26 09:15:02 UTC; every entry is sealed.',
    );
    expect(sealingText({ ...base, unsealed: 1 })).toContain('1 newer entry awaits the next seal');
    expect(sealingText({ ...base, unsealed: 1200 })).toContain('1,200 newer entries await the next seal');
  });

  it('never claims a seal it could not check, or one not made yet', () => {
    expect(sealingText({ ...base, configured: false })).toContain('not checked');
    expect(sealingText({ ...base, sealedThrough: null, sealedAt: null, seals: 0 })).toContain(
      'Not sealed yet',
    );
  });
});
