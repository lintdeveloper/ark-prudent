import type { ActorContext } from '@ark-prudent/auth';

export class ListAccessGrantsQuery {
  constructor(
    public readonly actor: ActorContext,
    public readonly transactionId: string,
  ) {}
}
