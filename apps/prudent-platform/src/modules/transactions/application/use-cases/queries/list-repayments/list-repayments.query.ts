import type { ActorContext } from '@ark-prudent/auth';

export class ListRepaymentsQuery {
  constructor(
    public readonly actor: ActorContext,
    public readonly transactionId: string,
  ) {}
}
