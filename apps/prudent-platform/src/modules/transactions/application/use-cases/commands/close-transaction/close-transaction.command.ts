import type { ActorContext } from '@ark-prudent/auth';
import type { CloseTransactionRequest } from '@ark-prudent/contracts';

export class CloseTransactionCommand {
  constructor(
    public readonly actor: ActorContext,
    public readonly transactionId: string,
    public readonly input: CloseTransactionRequest,
  ) {}
}
