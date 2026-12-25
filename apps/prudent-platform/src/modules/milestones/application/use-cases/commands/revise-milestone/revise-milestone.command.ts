import type { ActorContext } from '@ark-prudent/auth';
import type { UpdateMilestoneRequest } from '@ark-prudent/contracts';

export class ReviseMilestoneCommand {
  constructor(
    public readonly actor: ActorContext,
    public readonly milestoneId: string,
    public readonly input: UpdateMilestoneRequest,
  ) {}
}
