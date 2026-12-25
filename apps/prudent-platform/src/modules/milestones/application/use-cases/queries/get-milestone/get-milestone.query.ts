import type { ActorContext } from '@ark-prudent/auth';

export class GetMilestoneQuery {
  constructor(
    public readonly actor: ActorContext,
    public readonly milestoneId: string,
  ) {}
}
