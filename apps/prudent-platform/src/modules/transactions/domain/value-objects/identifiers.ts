import { v7 as uuidv7 } from 'uuid';
import { Id } from '../../../../domain/base/id.base';

/** A transaction's identity. */
export class TransactionId extends Id {
  public static create(): TransactionId {
    return new this(uuidv7());
  }

  /** An id received from outside (a route or a request). @throws {RangeError} if it is not a UUID. */
  public static fromString(id: string): TransactionId {
    return new this(id);
  }

  /** An id read back from the database. */
  public static fromPersistence(id: string): TransactionId {
    return new this(id, { fromStorage: true });
  }
}

/** One principal repayment's identity. */
export class RepaymentId extends Id {
  public static create(): RepaymentId {
    return new this(uuidv7());
  }

  public static fromString(id: string): RepaymentId {
    return new this(id);
  }

  public static fromPersistence(id: string): RepaymentId {
    return new this(id, { fromStorage: true });
  }
}

/** An investor's contractual access to a transaction's records (ADR-023). */
export class AccessGrantId extends Id {
  public static create(): AccessGrantId {
    return new this(uuidv7());
  }

  public static fromString(id: string): AccessGrantId {
    return new this(id);
  }

  public static fromPersistence(id: string): AccessGrantId {
    return new this(id, { fromStorage: true });
  }
}

/** One correction or amendment's identity. */
export class AmendmentId extends Id {
  public static create(): AmendmentId {
    return new this(uuidv7());
  }
}
