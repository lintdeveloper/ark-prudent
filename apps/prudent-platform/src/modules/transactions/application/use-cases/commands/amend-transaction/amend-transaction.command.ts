import type { ActorContext } from '@ark-prudent/auth';
import type { AmendTransactionRequest } from '@ark-prudent/contracts';

export class AmendTransactionCommand {
  constructor(
    public readonly actor: ActorContext,
    public readonly transactionId: string,
    public readonly input: AmendTransactionRequest,
  ) {}
}
