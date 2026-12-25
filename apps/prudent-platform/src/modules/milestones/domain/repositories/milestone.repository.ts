import type { Tx } from '@ark-prudent/database';
import type { Milestone, TransactionTerms } from '../model';
import type { MilestoneId } from '../value-objects';

export const MILESTONE_REPOSITORY = Symbol('MILESTONE_REPOSITORY');

/** Milestones, in the caller's tenant transaction. */
export interface IMilestoneRepository {
  findByIdForUpdate(id: MilestoneId, tx: Tx): Promise<Milestone | null>;
  createInTransaction(milestone: Milestone, tx: Tx): Promise<void>;
  saveInTransaction(milestone: Milestone, tx: Tx): Promise<void>;
  /** The terms a milestone must fit inside, for a transaction the caller can see; null otherwise. */
  findTerms(transactionId: string, tx: Tx): Promise<TransactionTerms | null>;
}
