import type { ActorContext } from '@ark-prudent/auth';

export class GetTransactionMarketQuery {
  constructor(
    public readonly actor: ActorContext,
    public readonly transactionId: string,
  ) {}
}
