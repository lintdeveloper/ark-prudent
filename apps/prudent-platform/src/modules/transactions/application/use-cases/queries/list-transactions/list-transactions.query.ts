import type { ActorContext } from '@ark-prudent/auth';
import type { PageRequest } from '../../../../../../infrastructure/keyset';

export class ListTransactionsQuery {
  constructor(
    public readonly actor: ActorContext,
    public readonly page: PageRequest,
  ) {}
}
