import type { ActorContext } from '@ark-prudent/auth';
import type { CreateTransactionRequest } from '@ark-prudent/contracts';

export class OpenTransactionCommand {
  constructor(
    public readonly actor: ActorContext,
    public readonly input: CreateTransactionRequest,
  ) {}
}
