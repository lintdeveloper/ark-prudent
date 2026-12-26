import { describe, expect, it } from 'vitest';
import { formatCompact, formatMinorUnits, formatMoney } from './money.js';

describe('formatMinorUnits', () => {
  it.each([
    ['0', '0.00'],
    ['5', '0.05'],
    ['99', '0.99'],
    ['100', '1.00'],
    ['123456789', '1,234,567.89'],
    ['000123456', '1,234.56'],
    ['-250000', '-2,500.00'],
    // Beyond Number.MAX_SAFE_INTEGER: string arithmetic loses nothing.
    ['9223372036854775807', '92,233,720,368,547,758.07'],
  ])('%s kobo reads %s', (kobo, text) => {
    expect(formatMinorUnits(kobo)).toBe(text);
  });

  it('puts the naira sign in front, and the code for currencies it has no sign for', () => {
    expect(formatMoney('15000000', 'NGN')).toBe('₦150,000.00');
    expect(formatMoney('15000000', 'KES')).toBe('KES 150,000.00');
  });
});

describe('formatCompact', () => {
  it.each([
    ['15000000000', '₦150m'],
    ['13000000000', '₦130m'],
    ['10384000000', '₦103.8m'],
    ['118000000', '₦1.18m'],
    ['1250000000', '₦12.5m'],
    ['85000000', '₦850k'],
    ['1999999999', '₦20m'], // ₦19,999,999.99 rounds to the shown precision, never truncates to 19.99
    ['99900', '₦999'],
    ['99996000', '₦1m'], // ₦999,960 would otherwise read ₦1000k
    ['99994000', '₦999.9k'],
    ['99999600000', '₦1bn'],
    ['-500000000', '-₦5m'],
    ['150000000000', '₦1.5bn'],
  ])('%s kobo reads %s', (kobo, text) => {
    expect(formatCompact(kobo, 'NGN')).toBe(text);
  });
});
