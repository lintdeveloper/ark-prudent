import { Entity } from '../../../../domain/base/entity.base';
import type { Money } from '../../../../domain/value-objects/money.vo';
import { RepaymentId } from '../value-objects';

/**
 * One entry in a transaction's principal repayment ledger. An entity inside the Transaction
 * aggregate: created only through `Transaction.recordRepayment`, and never changed afterwards.
 */
export class Repayment extends Entity<RepaymentId> {
  private constructor(
    id: RepaymentId,
    private readonly _reference: string,
    private readonly _amount: Money,
    private readonly _receivedOn: string,
    private readonly _recordedByUserId: string,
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
    );
  }

  static fromPersistence(row: {
    id: string;
    reference: string;
    amount: Money;
    receivedOn: string;
    recordedByUserId: string;
    recordedAt: Date;
  }): Repayment {
    return new Repayment(
      RepaymentId.fromPersistence(row.id),
      row.reference,
      row.amount,
      row.receivedOn,
      row.recordedByUserId,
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

  /** Whether a request with this reference describes this same repayment (a replay). */
  isSameAs(amount: Money, receivedOn: string): boolean {
    return this._amount.equals(amount) && this._receivedOn === receivedOn;
  }
}
