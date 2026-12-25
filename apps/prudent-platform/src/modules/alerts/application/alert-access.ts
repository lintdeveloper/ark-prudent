import type { Recommendation as RecommendationView, RiskAlert as AlertView } from '@ark-prudent/contracts';
import type { Tx } from '@ark-prudent/database';
import { ApiException } from '../../../infrastructure/api-exception';
import type { Member } from '../../organizations/domain/membership';
import { readAlerts, readRecommendations } from '../infrastructure/persistence/alert-read';

/** Lookups the alert and recommendation use cases share. */
export {
  canSeeTransaction,
  requireVisibleTransaction as requireTransaction,
} from '../../transactions/infrastructure/persistence/visibility';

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
