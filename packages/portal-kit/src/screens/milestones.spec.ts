import { describe, expect, it } from 'vitest';
import { isRevisable, nairaInput } from './milestones.js';

describe('nairaInput', () => {
  it('writes kobo back as the plain naira the form reads', () => {
    expect(nairaInput('3000000000')).toBe('30000000');
    expect(nairaInput('3000000050')).toBe('30000000.50');
    expect(nairaInput('7')).toBe('0.07');
  });
});

describe('isRevisable', () => {
  it('keeps a milestone met by data correctable, and a confirmed or cancelled one final', () => {
    expect(isRevisable({ kind: 'procurement', status: 'achieved' })).toBe(true);
    expect(isRevisable({ kind: 'repayment', status: 'achieved' })).toBe(true);
    expect(isRevisable({ kind: 'activity', status: 'overdue' })).toBe(true);
    expect(isRevisable({ kind: 'activity', status: 'achieved' })).toBe(false);
    expect(isRevisable({ kind: 'procurement', status: 'cancelled' })).toBe(false);
  });
});
