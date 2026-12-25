import type { ActorContext } from '@ark-prudent/auth';

export class ListTransactionMilestonesQuery {
  constructor(
    public readonly actor: ActorContext,
    public readonly transactionId: string,
  ) {}
}
