import { DomainEvent } from '../../../../domain/base/domain-event.base';
import type { MilestoneId } from '../value-objects';

type Base = { milestoneId: string; transactionId: string; kind: string };

export class MilestoneSet extends DomainEvent<
  MilestoneId,
  Base & {
    title: string;
    description: string | null;
    dueDate: string;
    targetVolume: string | null;
    targetAmount: string | null;
    byUserId: string;
  }
> {
  getEventName(): string {
    return 'milestone.set';
  }
}
/** A change to an open milestone: each changed field with its old and new value, and why. */
export class MilestoneRevised extends DomainEvent<
  MilestoneId,
  Base & {
    changes: Record<string, { from: string | null; to: string | null }>;
    reason: string;
    byUserId: string;
  }
> {
  getEventName(): string {
    return 'milestone.revised';
  }
}
export class MilestoneAchieved extends DomainEvent<
  MilestoneId,
  Base & { reportId: string; note: string | null; byUserId: string }
> {
  getEventName(): string {
    return 'milestone.achieved';
  }
}
export class MilestoneCancelled extends DomainEvent<
  MilestoneId,
  Base & { reason: string; byUserId: string }
> {
  getEventName(): string {
    return 'milestone.cancelled';
  }
}
