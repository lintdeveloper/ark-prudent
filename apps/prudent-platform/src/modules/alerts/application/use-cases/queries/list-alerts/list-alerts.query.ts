import type { ActorContext } from '@ark-prudent/auth';
import type { AlertStatus } from '@ark-prudent/contracts';

export class ListAlertsQuery {
  constructor(
    public readonly actor: ActorContext,
    public readonly status?: AlertStatus,
  ) {}
}
