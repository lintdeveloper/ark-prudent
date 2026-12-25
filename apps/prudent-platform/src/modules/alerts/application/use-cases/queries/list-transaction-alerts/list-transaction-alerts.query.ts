import type { ActorContext } from '@ark-prudent/auth';

export class ListTransactionAlertsQuery {
  constructor(
    public readonly actor: ActorContext,
    public readonly transactionId: string,
  ) {}
}
