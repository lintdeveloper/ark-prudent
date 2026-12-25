import type { ActorContext } from '@ark-prudent/auth';
import type { RecordedRepayment, ReverseRepaymentRequest } from '@ark-prudent/contracts';

export class ReverseRepaymentCommand {
  constructor(
    public readonly actor: ActorContext,
    public readonly transactionId: string,
    public readonly repaymentId: string,
    public readonly input: ReverseRepaymentRequest,
  ) {}
}

/** `replayed` becomes the `Idempotent-Replayed` header; it is not part of the body. */
export type ReverseRepaymentResult = { reversal: RecordedRepayment; replayed: boolean };
