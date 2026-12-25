import type { ActorContext } from '@ark-prudent/auth';

export class AcknowledgeAlertCommand {
  constructor(
    public readonly actor: ActorContext,
    public readonly alertId: string,
    public readonly note?: string,
  ) {}
}
