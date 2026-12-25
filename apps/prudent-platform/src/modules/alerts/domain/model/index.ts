export {
  type Priority,
  Recommendation,
  type RecommendationSnapshot,
  type RecommendationStatus,
  type ResponsibleParty,
} from './recommendation.aggregate';
export {
  type AlertObservation,
  type Reading,
  RiskAlert,
  type RiskAlertSnapshot,
} from './risk-alert.aggregate';
export { evaluateShortfall, type ShortfallEvaluation, thousandths } from './shortfall';
