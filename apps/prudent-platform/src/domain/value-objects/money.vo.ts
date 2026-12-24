import { ValueObject } from '../base/value-object.base';

/** The largest amount a PostgreSQL BIGINT column holds. */
export const MAX_AMOUNT = 9_223_372_036_854_775_807n;

interface MoneyProps {
  amount: bigint;
  currency: string;
}

/**
 * An amount of money: an integer in the currency's smallest unit (kobo for NGN) and its currency.
 *
 * Never invalid: it cannot be negative, cannot exceed what the database stores, and refuses
 * arithmetic across currencies, so "₦ + $" or a balance below zero is an error where it happens
 * rather than a wrong number later. Amounts are `bigint`; floating point never touches money
 * (ADR-024).
 */
export class Money extends ValueObject<MoneyProps> {
  private constructor(props: MoneyProps) {
    super(props);
  }

  static create(amount: bigint, currency: string): Money {
    if (!/^[A-Z]{3}$/.test(currency)) throw new RangeError(`not an ISO 4217 currency code: ${currency}`);
    if (amount < 0n) throw new RangeError('money cannot be negative');
    if (amount > MAX_AMOUNT) throw new RangeError('money exceeds the largest storable amount');
    return new Money({ amount, currency });
  }

  /** From the wire or the database: a string of digits (already validated as such at the edge). */
  static fromDigits(digits: string, currency: string): Money {
    if (!/^[0-9]{1,19}$/.test(digits)) throw new RangeError('money must be a string of digits');
    return Money.create(BigInt(digits), currency);
  }

  static zero(currency: string): Money {
    return Money.create(0n, currency);
  }

  get amount(): bigint {
    return this.props.amount;
  }

  get currency(): string {
    return this.props.currency;
  }

  add(other: Money): Money {
    return Money.create(this.amount + this.same(other).amount, this.currency);
  }

  /** Refuses to go below zero: a negative balance is a broken invariant, not a value. */
  subtract(other: Money): Money {
    return Money.create(this.amount - this.same(other).amount, this.currency);
  }

  isGreaterThan(other: Money): boolean {
    return this.amount > this.same(other).amount;
  }

  isZero(): boolean {
    return this.amount === 0n;
  }

  /** The wire form: digits only, the currency travels beside it (ADR-024). */
  override toString(): string {
    return this.amount.toString();
  }

  private same(other: Money): Money {
    if (other.currency !== this.currency)
      throw new RangeError(`cannot combine ${this.currency} with ${other.currency}`);
    return other;
  }
}
