import { describe, expect, it } from 'vitest';
import { isReversible, thresholdInput, volumeInput } from './transaction-terms.js';

describe('the change form shows stored terms as a person types them', () => {
  it('drops insignificant zeros from a volume and shows basis points as a percentage', () => {
    expect(volumeInput('1200.500')).toBe('1200.5');
    expect(volumeInput('120.000')).toBe('120');
    expect(volumeInput('120')).toBe('120');
    expect(thresholdInput(1250)).toBe('12.5');
    expect(thresholdInput(1000)).toBe('10');
  });
});

describe('isReversible', () => {
  const r = {
    id: 'r',
    reference: 'R',
    amount: '1',
    receivedOn: '2027-01-01',
    reverses: null,
    reversalReason: null,
  };
  it('offers a reversal once, on a repayment, never on a reversal', () => {
    expect(isReversible({ ...r, kind: 'repayment', reversedBy: null })).toBe(true);
    expect(isReversible({ ...r, kind: 'repayment', reversedBy: 'REV-R' })).toBe(false);
    expect(isReversible({ ...r, kind: 'reversal', reversedBy: null })).toBe(false);
  });
});
