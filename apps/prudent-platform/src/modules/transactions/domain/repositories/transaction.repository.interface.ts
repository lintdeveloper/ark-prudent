import type { Tx } from '@ark-prudent/database';
import type { Member } from '../../../organizations/domain/membership';
import type { AmendmentContext, ClosureContext, Party, Transaction } from '../model';
import type { TransactionId } from '../value-objects';

export const TRANSACTION_REPOSITORY = Symbol('TRANSACTION_REPOSITORY');

/**
 * Loads and saves the Transaction aggregate. Reads for display (lists, exposure, the book) are
 * queries and do not come through here. Every method runs in the caller's database transaction, so
 * the change, its audit entry and any outbox event commit together.
 */
export interface ITransactionRepository {
  /** The organizations a new transaction names, as parties. Missing ids are simply absent. */
  findParties(ids: string[], tx: Tx): Promise<Map<string, Party>>;

  /**
   * Inserts a newly opened transaction and its investor's access grant. Returns false when the
   * reference is already used in this tenant: decided by the unique key, so concurrent creates get
   * one insert and one false, never an error.
   */
  createInTransaction(transaction: Transaction, tx: Tx): Promise<boolean>;

  /**
   * The whole aggregate with its repayment ledger, under a lock on the transaction row, so
   * concurrent changes to one transaction are decided one after another. `null` if it does not
   * exist or the member may not see it (the same predicate as every read).
   */
  findVisibleForUpdate(member: Member, id: TransactionId, tx: Tx): Promise<Transaction | null>;

  /**
   * Appends the repayments recorded since loading (the ledger is never updated in place), and
   * writes a correction or amendment: the new terms with the record of what changed, or a closure:
   * the status and its record, then the grant it ends (ADR-033).
   */
  saveInTransaction(transaction: Transaction, tx: Tx): Promise<void>;

  /** What a change of terms must not contradict. Read under the transaction row's lock. */
  findAmendmentContext(id: TransactionId, tx: Tx): Promise<AmendmentContext>;

  /** What closing must not leave behind, and the grant it ends. Read under the transaction row's lock. */
  findClosureContext(id: TransactionId, tx: Tx): Promise<ClosureContext>;
}
