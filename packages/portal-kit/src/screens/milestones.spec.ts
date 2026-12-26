import { describe, expect, it } from 'vitest';
import { parseNaira } from '../actions/forms.js';
import { isRevisable, nairaInput } from './milestones.js';

describe('nairaInput', () => {
  it('writes kobo back as grouped naira, which the form reads back to the same kobo', () => {
    expect(nairaInput('3000000000')).toBe('30,000,000');
    expect(nairaInput('3000000050')).toBe('30,000,000.50');
    expect(nairaInput('100000')).toBe('1,000');
    expect(nairaInput('99999')).toBe('999.99');
    expect(nairaInput('7')).toBe('0.07');
    for (const kobo of ['3000000050', '100000', '7', '123456789012'])
      expect(parseNaira(nairaInput(kobo))).toBe(kobo);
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
