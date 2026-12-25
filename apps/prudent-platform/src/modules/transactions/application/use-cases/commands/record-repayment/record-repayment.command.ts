import type { ActorContext } from '@ark-prudent/auth';
import type { RecordRepaymentRequest, RecordedRepayment } from '@ark-prudent/contracts';

export class RecordRepaymentCommand {
  constructor(
    public readonly actor: ActorContext,
    public readonly transactionId: string,
    public readonly input: RecordRepaymentRequest,
  ) {}
}

/** `replayed` becomes the `Idempotent-Replayed` header; it is not part of the body. */
export type RecordRepaymentResult = { recorded: RecordedRepayment; replayed: boolean };
