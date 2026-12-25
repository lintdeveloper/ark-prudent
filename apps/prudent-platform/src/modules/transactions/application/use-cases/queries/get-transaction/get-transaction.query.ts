import type { ActorContext } from '@ark-prudent/auth';

export class GetTransactionQuery {
  constructor(
    public readonly actor: ActorContext,
    public readonly transactionId: string,
  ) {}
}
