import type { ActorContext } from '@ark-prudent/auth';

export class ListAmendmentsQuery {
  constructor(
    public readonly actor: ActorContext,
    public readonly transactionId: string,
  ) {}
}
