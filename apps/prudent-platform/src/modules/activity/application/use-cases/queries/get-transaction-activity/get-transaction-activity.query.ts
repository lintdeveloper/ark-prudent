import type { ActorContext } from '@ark-prudent/auth';

export class GetTransactionActivityQuery {
  constructor(
    public readonly actor: ActorContext,
    public readonly transactionId: string,
  ) {}
}
