import type { ActorContext } from '@ark-prudent/auth';

export class ResolveAlertCommand {
  constructor(
    public readonly actor: ActorContext,
    public readonly alertId: string,
    public readonly reason: string,
  ) {}
}
