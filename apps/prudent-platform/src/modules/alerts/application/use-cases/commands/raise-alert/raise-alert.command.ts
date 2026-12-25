import type { ActorContext } from '@ark-prudent/auth';
import type { RaiseAlertRequest } from '@ark-prudent/contracts';

export class RaiseAlertCommand {
  constructor(
    readonly actor: ActorContext,
    readonly transactionId: string,
    readonly input: RaiseAlertRequest,
  ) {}
}
