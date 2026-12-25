import type { ActorContext } from '@ark-prudent/auth';

export class CancelMilestoneCommand {
  constructor(
    public readonly actor: ActorContext,
    public readonly milestoneId: string,
    public readonly reason: string,
  ) {}
}
