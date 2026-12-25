import type { ActorContext } from '@ark-prudent/auth';

export class GetAlertQuery {
  constructor(
    public readonly actor: ActorContext,
    public readonly alertId: string,
  ) {}
}
