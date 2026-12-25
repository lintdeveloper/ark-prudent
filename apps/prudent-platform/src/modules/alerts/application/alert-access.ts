import type { Recommendation as RecommendationView, RiskAlert as AlertView } from '@ark-prudent/contracts';
import type { Tx } from '@ark-prudent/database';
import { ApiException } from '../../../infrastructure/api-exception';
import type { Member } from '../../organizations/domain/membership';
import { visibleTransactions } from '../../transactions/infrastructure/persistence/visibility';
import { readAlerts, readRecommendations } from '../infrastructure/persistence/alert-read';

/** Lookups the alert and recommendation use cases share. Record-level access is ADR-023's predicate. */
export async function canSeeTransaction(tx: Tx, member: Member, transactionId: string): Promise<boolean> {
  const [found] = await tx.$queryRaw<unknown[]>`
    SELECT 1 FROM transactions t WHERE t.id = ${transactionId}::uuid AND ${visibleTransactions(member)}`;
  return Boolean(found);
}

export async function requireTransaction(tx: Tx, member: Member, transactionId: string): Promise<void> {
  if (!(await canSeeTransaction(tx, member, transactionId)))
    throw new ApiException('not_found', { message: 'Transaction not found.' });
}

export async function alertView(tx: Tx, member: Member, id: string): Promise<AlertView> {
  const [alert] = await readAlerts(tx, member, { id });
  if (!alert) throw alertNotFound();
  return alert;
}

export async function recommendationView(tx: Tx, member: Member, id: string): Promise<RecommendationView> {
  const [r] = await readRecommendations(tx, member, { id });
  if (!r) throw recommendationNotFound();
  return r;
}

export const alertNotFound = () => new ApiException('not_found', { message: 'Alert not found.' });
export const recommendationNotFound = () =>
  new ApiException('not_found', { message: 'Recommendation not found.' });
