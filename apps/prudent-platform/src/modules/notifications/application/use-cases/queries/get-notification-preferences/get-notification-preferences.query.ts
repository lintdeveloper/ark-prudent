import type { ActorContext } from '@ark-prudent/auth';

export class GetNotificationPreferencesQuery {
  constructor(public readonly actor: ActorContext) {}
}
