import { describe, expect, it } from 'vitest';
import { MAX_AMOUNT, Money } from './money.vo';

const ngn = (n: bigint) => Money.create(n, 'NGN');

describe('Money', () => {
  it('adds, subtracts and compares exactly, beyond the range of a JSON number', () => {
    const big = ngn(9_007_199_254_740_993n); // 2^53 + 1: a float would round this
    expect(big.add(ngn(1n)).toString()).toBe('9007199254740994');
    expect(big.subtract(ngn(3n)).amount).toBe(9_007_199_254_740_990n);
    expect(big.isGreaterThan(ngn(9_007_199_254_740_992n))).toBe(true);
    expect(ngn(5n).equals(ngn(5n))).toBe(true);
    expect(ngn(5n).equals(Money.create(5n, 'USD'))).toBe(false);
  });

  it('is never negative and never larger than a BIGINT', () => {
    expect(() => ngn(-1n)).toThrow(/negative/);
    expect(() => ngn(3n).subtract(ngn(4n))).toThrow(/negative/);
    expect(() => ngn(MAX_AMOUNT).add(ngn(1n))).toThrow(/largest/);
    expect(ngn(MAX_AMOUNT).amount).toBe(MAX_AMOUNT);
  });

  it('refuses to combine two currencies', () => {
    expect(() => ngn(1n).add(Money.create(1n, 'USD'))).toThrow(/NGN with USD/);
    expect(() => ngn(1n).isGreaterThan(Money.create(1n, 'USD'))).toThrow(/NGN with USD/);
  });

  it('parses only digit strings and a real currency code', () => {
    expect(Money.fromDigits('1500', 'NGN').amount).toBe(1500n);
    for (const bad of ['12.5', '-3', '1e9', '', ' 1']) expect(() => Money.fromDigits(bad, 'NGN')).toThrow();
    expect(() => Money.fromDigits('1', 'naira')).toThrow(/currency/);
  });

  it('cannot be changed after it is made', () => {
    const m = ngn(1n);
    expect(() => {
      (m as unknown as { props: { amount: bigint } }).props.amount = 2n;
    }).toThrow();
    expect(m.amount).toBe(1n);
  });
});
