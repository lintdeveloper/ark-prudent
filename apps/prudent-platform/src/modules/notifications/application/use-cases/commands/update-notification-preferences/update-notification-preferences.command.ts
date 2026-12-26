import type { ActorContext } from '@ark-prudent/auth';
import type { UpdateNotificationPreferencesRequest } from '@ark-prudent/contracts';

export class UpdateNotificationPreferencesCommand {
  constructor(
    public readonly actor: ActorContext,
    public readonly input: UpdateNotificationPreferencesRequest,
  ) {}
}
