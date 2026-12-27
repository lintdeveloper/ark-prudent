import { describe, expect, it } from 'vitest';
import { type AlertFilter, type AlertStatus, matchesAlertFilter, unresolvedByTransaction } from './types.js';

const alert = (status: AlertStatus, transactionId = 'tx-1') => ({ status, transactionId });
const FILTERS: AlertFilter[] = ['unresolved', 'open', 'acknowledged', 'resolved'];
const inFilters = (status: AlertStatus) => FILTERS.filter((f) => matchesAlertFilter(f, alert(status)));

describe('alert filters and the unresolved aggregate', () => {
  it('an open alert is open and unresolved', () => {
    expect(inFilters('open')).toEqual(['unresolved', 'open']);
  });

  it('an acknowledged alert is unresolved but not open', () => {
    expect(inFilters('acknowledged')).toEqual(['unresolved', 'acknowledged']);
  });

  it('a resolved alert is never counted as unresolved', () => {
    expect(inFilters('resolved')).toEqual(['resolved']);
  });

  it('a cleared alert, back within its threshold, is neither open nor unresolved', () => {
    expect(inFilters('cleared')).toEqual([]);
  });

  it("each transaction's unresolved count is open plus acknowledged, and matches the Unresolved filter", () => {
    const book = [
      alert('open', 'alpha'),
      alert('acknowledged', 'alpha'),
      alert('resolved', 'alpha'),
      alert('cleared', 'alpha'),
      alert('acknowledged', 'horizon'),
      alert('resolved', 'meridian'),
    ];
    const counts = unresolvedByTransaction(book);
    expect(Object.fromEntries(counts)).toEqual({ alpha: 2, horizon: 1 });

    for (const tx of ['alpha', 'horizon', 'meridian']) {
      const mine = book.filter((a) => a.transactionId === tx);
      const count = (f: AlertFilter) => mine.filter((a) => matchesAlertFilter(f, a)).length;
      expect(counts.get(tx) ?? 0).toBe(count('unresolved'));
      expect(count('unresolved')).toBe(count('open') + count('acknowledged'));
    }
  });
});
