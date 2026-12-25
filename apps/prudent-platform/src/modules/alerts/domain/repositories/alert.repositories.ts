import type { Tx } from '@ark-prudent/database';
import type { Recommendation, RiskAlert } from '../model';
import type { RecommendationId, RiskAlertId } from '../value-objects';

export const RISK_ALERT_REPOSITORY = Symbol('RISK_ALERT_REPOSITORY');
export const RECOMMENDATION_REPOSITORY = Symbol('RECOMMENDATION_REPOSITORY');

/** Risk alerts, in the caller's tenant transaction. */
export interface IRiskAlertRepository {
  /** The unresolved alert for this transaction and rule, row locked; null when there is none. */
  findUnresolvedForUpdate(transactionId: string, rule: string, tx: Tx): Promise<RiskAlert | null>;
  findByIdForUpdate(id: RiskAlertId, tx: Tx): Promise<RiskAlert | null>;
  createInTransaction(alert: RiskAlert, tx: Tx): Promise<void>;
  /** Writes the alert row and appends its new observations. */
  saveInTransaction(alert: RiskAlert, tx: Tx): Promise<void>;
}

export interface IRecommendationRepository {
  findByIdForUpdate(id: RecommendationId, tx: Tx): Promise<Recommendation | null>;
  createInTransaction(recommendation: Recommendation, tx: Tx): Promise<void>;
  saveInTransaction(recommendation: Recommendation, tx: Tx): Promise<void>;
}
