import { describe, expect, it } from 'vitest';
import { exposureByInvestor, outstandingPrincipal, totalExposure } from './exposure';

const m = (naira: number) => BigInt(naira) * 1_000_000n * 100n; // ₦ millions to kobo

// The assessment's sample book (section 5).
const book = [
  { investorId: 'A', investorName: 'Investor A', capitalDeployedKobo: m(100), principalRepaidKobo: m(20) }, // Alpha
  { investorId: 'A', investorName: 'Investor A', capitalDeployedKobo: m(50), principalRepaidKobo: m(0) }, // Horizon
  { investorId: 'B', investorName: 'Investor B', capitalDeployedKobo: m(60), principalRepaidKobo: m(10) }, // Meridian
];

describe('exposure', () => {
  it('computes each transaction outstanding from deployed and repaid', () => {
    expect(book.map(outstandingPrincipal)).toEqual([m(80), m(50), m(50)]);
  });

  it('reproduces the assessment figures: Investor A ₦130m, Investor B ₦50m, book ₦180m', () => {
    const [a, b] = exposureByInvestor(book);
    expect(a).toMatchObject({ id: 'A', totals: { outstandingPrincipalKobo: m(130), transactionCount: 2 } });
    expect(b).toMatchObject({ id: 'B', totals: { outstandingPrincipalKobo: m(50), transactionCount: 1 } });
    expect(totalExposure(book)).toEqual({
      transactionCount: 3,
      capitalDeployedKobo: m(210),
      principalRepaidKobo: m(30),
      outstandingPrincipalKobo: m(180),
    });
  });

  it('is exact beyond 2^53 kobo, where a JSON number would round', () => {
    const big = 9_007_199_254_740_993n;
    expect(outstandingPrincipal({ capitalDeployedKobo: big, principalRepaidKobo: 1n })).toBe(
      9_007_199_254_740_992n,
    );
  });

  it('refuses a position whose repayments exceed its principal instead of reporting negative exposure', () => {
    expect(() => outstandingPrincipal({ capitalDeployedKobo: m(10), principalRepaidKobo: m(11) })).toThrow(
      RangeError,
    );
  });
});
