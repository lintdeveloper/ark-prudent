import type { PageRequest } from '../../../../../../infrastructure/keyset';
import type { ActorContext } from '@ark-prudent/auth';

export class GetTransactionActivityQuery {
  constructor(
    public readonly actor: ActorContext,
    public readonly transactionId: string,
    public readonly page: PageRequest,
  ) {}
}
