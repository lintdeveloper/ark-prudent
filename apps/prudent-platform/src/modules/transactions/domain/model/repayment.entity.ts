import { Entity } from '../../../../domain/base/entity.base';
import type { Money } from '../../../../domain/value-objects/money.vo';
import { RepaymentId } from '../value-objects';

/** On a reversal (ADR-034): the repayment it undoes, and why. */
export type ReversalOf = { repaymentId: string; reason: string };

/**
 * One entry in a transaction's principal repayment ledger: a repayment, or a REVERSAL that undoes
 * the whole of one (ADR-034). An entity inside the Transaction aggregate: created only through
 * `Transaction.recordRepayment` or `Transaction.reverseRepayment`, and never changed afterwards.
 * `amount` is the size of the entry, always positive; a reversal counts against the principal
 * repaid (`signed`).
 */
export class Repayment extends Entity<RepaymentId> {
  private constructor(
    id: RepaymentId,
    private readonly _reference: string,
    private readonly _amount: Money,
    private readonly _receivedOn: string,
    private readonly _recordedByUserId: string,
    private readonly _reverses: ReversalOf | null,
    recordedAt?: Date,
  ) {
    super(id, recordedAt, recordedAt);
  }

  /** Only the aggregate calls this; it has already applied the ledger's rules. */
  static record(input: {
    reference: string;
    amount: Money;
    receivedOn: string;
    byUserId: string;
  }): Repayment {
    return new Repayment(
      RepaymentId.create(),
      input.reference,
      input.amount,
      input.receivedOn,
      input.byUserId,
      null,
    );
  }

  /** Only the aggregate calls this; it has already checked the repayment may be reversed. */
  static reverse(input: {
    of: Repayment;
    reference: string;
    reason: string;
    receivedOn: string;
    byUserId: string;
  }): Repayment {
    return new Repayment(
      RepaymentId.create(),
      input.reference,
      input.of.amount,
      input.receivedOn,
      input.byUserId,
      {
        repaymentId: input.of.id.value,
        reason: input.reason,
      },
    );
  }

  static fromPersistence(row: {
    id: string;
    reference: string;
    amount: Money;
    receivedOn: string;
    recordedByUserId: string;
    recordedAt: Date;
    reverses: ReversalOf | null;
  }): Repayment {
    return new Repayment(
      RepaymentId.fromPersistence(row.id),
      row.reference,
      row.amount,
      row.receivedOn,
      row.recordedByUserId,
      row.reverses,
      row.recordedAt,
    );
  }

  get reference(): string {
    return this._reference;
  }

  get amount(): Money {
    return this._amount;
  }

  get receivedOn(): string {
    return this._receivedOn;
  }

  get recordedByUserId(): string {
    return this._recordedByUserId;
  }

  /** On a reversal: the repayment it undoes. Null on a repayment. */
  get reverses(): ReversalOf | null {
    return this._reverses;
  }

  get isReversal(): boolean {
    return this._reverses !== null;
  }

  /** Whether a request with this reference describes this same repayment (a replay). */
  isSameAs(amount: Money, receivedOn: string): boolean {
    return !this.isReversal && this._amount.equals(amount) && this._receivedOn === receivedOn;
  }
}
