import type { ActorContext } from '@ark-prudent/auth';
import type { MilestoneKind, MilestoneStatus } from '@ark-prudent/contracts';

export class ListMilestonesQuery {
  constructor(
    public readonly actor: ActorContext,
    public readonly filter: { status?: MilestoneStatus; kind?: MilestoneKind },
  ) {}
}
