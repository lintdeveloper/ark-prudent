import type { ActorContext } from '@ark-prudent/auth';
import type { AchieveMilestoneRequest } from '@ark-prudent/contracts';

export class AchieveMilestoneCommand {
  constructor(
    public readonly actor: ActorContext,
    public readonly milestoneId: string,
    public readonly input: AchieveMilestoneRequest,
  ) {}
}
