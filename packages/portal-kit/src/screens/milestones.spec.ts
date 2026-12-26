import { describe, expect, it } from 'vitest';
import { nairaInput } from './milestones.js';

describe('nairaInput', () => {
  it('writes kobo back as the plain naira the form reads', () => {
    expect(nairaInput('3000000000')).toBe('30000000');
    expect(nairaInput('3000000050')).toBe('30000000.50');
    expect(nairaInput('7')).toBe('0.07');
  });
});
