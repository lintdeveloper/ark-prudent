import { DomainEvent } from '../../../../domain/base/domain-event.base';
import type { RecommendationId, RiskAlertId } from '../value-objects';

type AlertBase = { alertId: string; transactionId: string; rule: string };
/** A shortfall reading (report, shortfall, threshold), or a scheduled rule's reading, or a manual alert's account. */
type Observed = { severity: string | null } & Record<string, unknown>;

export class AlertRaised extends DomainEvent<RiskAlertId, AlertBase & Observed> {
  getEventName(): string {
    return 'alert.raised';
  }
}
/** A later published report, still in breach. */
export class AlertObserved extends DomainEvent<
  RiskAlertId,
  AlertBase & Observed & { previousSeverity: string }
> {
  getEventName(): string {
    return 'alert.observed';
  }
}
/** A later published report back within the threshold: awaiting Prudent's review. */
export class AlertCleared extends DomainEvent<RiskAlertId, AlertBase & Observed> {
  getEventName(): string {
    return 'alert.cleared';
  }
}
/** A breach again while the alert was cleared and not yet resolved. */
export class AlertReopened extends DomainEvent<RiskAlertId, AlertBase & Observed> {
  getEventName(): string {
    return 'alert.reopened';
  }
}
export class AlertAcknowledged extends DomainEvent<
  RiskAlertId,
  AlertBase & { byUserId: string; note: string | null }
> {
  getEventName(): string {
    return 'alert.acknowledged';
  }
}
export class AlertResolved extends DomainEvent<
  RiskAlertId,
  AlertBase & { byUserId: string; reason: string }
> {
  getEventName(): string {
    return 'alert.resolved';
  }
}

type RecommendationBase = { recommendationId: string; transactionId: string };

export class RecommendationRecorded extends DomainEvent<
  RecommendationId,
  RecommendationBase & {
    alertId: string | null;
    title: string;
    priority: string;
    responsibleParty: string;
    dueDate: string | null;
    byUserId: string;
  }
> {
  getEventName(): string {
    return 'recommendation.recorded';
  }
}
export class RecommendationAnswered extends DomainEvent<
  RecommendationId,
  RecommendationBase & { byUserId: string }
> {
  getEventName(): string {
    return 'recommendation.answered';
  }
}
export class RecommendationClosed extends DomainEvent<
  RecommendationId,
  RecommendationBase & { status: 'done' | 'withdrawn'; byUserId: string; note: string }
> {
  getEventName(): string {
    return 'recommendation.closed';
  }
}
