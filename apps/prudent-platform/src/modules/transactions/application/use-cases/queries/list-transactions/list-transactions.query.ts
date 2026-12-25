import type { ActorContext } from '@ark-prudent/auth';

export class ListTransactionsQuery {
  constructor(public readonly actor: ActorContext) {}
}
