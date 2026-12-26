import { describe, expect, it } from 'vitest';
import { today } from './today.js';

describe('today', () => {
  it('is the date in Lagos, which is an hour ahead of UTC', () => {
    expect(today(new Date('2026-12-26T22:59:59Z'))).toBe('2026-12-26');
    expect(today(new Date('2026-12-26T23:00:00Z'))).toBe('2026-12-27');
  });

  it('reads the clock when not given a time', () => {
    expect(today()).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });
});
