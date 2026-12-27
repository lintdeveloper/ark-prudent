import { describe, expect, it } from 'vitest';
import { atText, chainText, verifies } from './audit.js';
import { periodText, quoted } from './market.js';
import { formatTimestamp } from '../views/format.js';

describe('market and audit text', () => {
  it('quotes a value in its own currency and unit', () => {
    expect(quoted(1450.25, { currency: 'USD', unit: 'tonne' })).toBe('USD 1,450.25 / tonne');
    expect(quoted(1450.256, { currency: 'USD', unit: 'tonne' })).toBe('USD 1,450.26 / tonne');
  });

  it('reads a monthly period as its month and a daily one as its date', () => {
    expect(periodText('2027-03-01', 'monthly')).toBe('March 2027');
    expect(periodText('2027-03-04', 'daily')).not.toBe('March 2027');
    expect(periodText('2027-03-04', 'daily')).toContain('2027');
  });

  it('shows market retrieval timestamps in WAT, including the timezone', () => {
    expect(formatTimestamp('2027-04-02T08:00:01.123Z')).toBe('02 Apr 2027, 09:00:01 WAT');
    expect(formatTimestamp(null)).toBe('—');
  });

  it('shows an entry to the second, so two in one minute read apart', () => {
    expect(atText('2027-04-02T08:00:01.123Z')).toBe('2027-04-02 08:00:01 UTC');
  });

  it('re-walks the whole chain on the landing view or when asked, never on a page or a filter', () => {
    expect(verifies({})).toBe(true);
    expect(verifies({ verify: '1' })).toBe(true);
    expect(verifies({ type: 'transaction.created', verify: '1' })).toBe(true);
    expect(verifies({ after: '100' })).toBe(false);
    expect(verifies({ type: 'transaction.created' })).toBe(false);
  });

  it('counts the checked chain in a sentence that reads right for one entry', () => {
    expect(chainText(1)).toBe('1 entry re-hashed, each linked to the one before.');
    expect(chainText(1234)).toBe('1,234 entries re-hashed, each linked to the one before.');
  });
});
