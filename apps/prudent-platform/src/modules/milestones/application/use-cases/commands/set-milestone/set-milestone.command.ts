import type { ActorContext } from '@ark-prudent/auth';
import type { CreateMilestoneRequest } from '@ark-prudent/contracts';

export class SetMilestoneCommand {
  constructor(
    public readonly actor: ActorContext,
    public readonly transactionId: string,
    public readonly input: CreateMilestoneRequest,
  ) {}
}
